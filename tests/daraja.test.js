const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const root = path.join(__dirname, '..');
const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'maverick-daraja-test-'));
const previousEnvironment = {};
const environmentKeys = [
  'DB_PATH',
  'NODE_ENV',
  'MPESA_ENV',
  'MPESA_CONSUMER_KEY',
  'MPESA_CONSUMER_SECRET',
  'MPESA_SHORTCODE',
  'MPESA_PASSKEY',
  'MPESA_CALLBACK_URL',
  'MPESA_CALLBACK_TOKEN'
];
environmentKeys.forEach(key => { previousEnvironment[key] = process.env[key]; });

process.env.DB_PATH = path.join(tempDirectory, 'test.db');
process.env.NODE_ENV = 'test';
delete process.env.MPESA_ENV;
process.env.MPESA_CONSUMER_KEY = 'test-consumer-key';
process.env.MPESA_CONSUMER_SECRET = 'test-consumer-secret';
process.env.MPESA_SHORTCODE = '174379';
process.env.MPESA_PASSKEY = 'test-passkey';
process.env.MPESA_CALLBACK_URL = 'https://sandbox.example.test/api/mpesa/callback';
process.env.MPESA_CALLBACK_TOKEN = 'a'.repeat(64);

execFileSync(process.execPath, [path.join(root, 'scripts', 'migrate.js')], {
  cwd: root,
  env: process.env,
  stdio: 'ignore'
});

const db = require('../db');
const app = require('../server');
const {
  callbackTokenMatches,
  normalizeMpesaPhone,
  readDarajaConfiguration
} = require('../daraja');

let server;
let port;
let checkoutSequence = 0;
const darajaRequests = [];
const originalFetch = global.fetch;

function postJson(urlPath, body) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: urlPath,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, response => {
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { responseBody += chunk; });
      response.on('end', () => resolve({
        status: response.statusCode,
        body: JSON.parse(responseBody)
      }));
    });
    request.on('error', reject);
    request.end(JSON.stringify(body));
  });
}

function createBooking(reference) {
  const selectedPackage = db.prepare("SELECT id, price FROM packages WHERE status = 'active' ORDER BY id LIMIT 1").get();
  db.prepare(`
    INSERT INTO bookings
      (reference, package_id, name, phone, email, travel_date, people, tour_type, total, status, created_at)
    VALUES (?, ?, 'Test Guest', '0712345678', 'guest@example.test', '2030-01-01', 1, 'Individual', ?, 'pending', ?)
  `).run(reference, selectedPackage.id, selectedPackage.price, new Date().toISOString());
}

before(async () => {
  global.fetch = async (url, options) => {
    darajaRequests.push({ url: String(url), options });
    if (String(url).includes('/oauth/')) {
      return new Response(JSON.stringify({ access_token: 'test-access-token' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    checkoutSequence += 1;
    return new Response(JSON.stringify({
      ResponseCode: '0',
      CheckoutRequestID: `ws_CO_test_${checkoutSequence}`,
      MerchantRequestID: `mr_test_${checkoutSequence}`,
      CustomerMessage: 'Check your phone.'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  port = server.address().port;
});

after(async () => {
  global.fetch = originalFetch;
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db.close();
  environmentKeys.forEach(key => {
    if (previousEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnvironment[key];
  });
  fs.rmSync(tempDirectory, { recursive: true, force: true });
});

test('normalizes supported Kenyan 07 phone formats and rejects other numbers', () => {
  assert.equal(normalizeMpesaPhone('0712 345 678'), '254712345678');
  assert.equal(normalizeMpesaPhone('+254 712-345-678'), '254712345678');
  assert.equal(normalizeMpesaPhone('712345678'), '254712345678');
  assert.equal(normalizeMpesaPhone('0112 345 678'), '');
});

test('uses sandbox by default and authenticates the callback token safely', () => {
  const configuration = readDarajaConfiguration();
  assert.equal(configuration.environment, 'sandbox');
  assert.equal(configuration.baseUrl, 'https://sandbox.safaricom.co.ke');
  assert.equal(new URL(configuration.callbackUrl).searchParams.get('token'), 'a'.repeat(64));
  assert.equal(callbackTokenMatches('a'.repeat(64), 'a'.repeat(64)), true);
  assert.equal(callbackTokenMatches('b'.repeat(64), 'a'.repeat(64)), false);
});

test('starts a sandbox STK push and marks the booking paid only for a matching callback', async () => {
  createBooking('MLT-90001');
  const amount = db.prepare("SELECT total FROM bookings WHERE reference = 'MLT-90001'").get().total;
  const pushResponse = await postJson('/api/mpesa/stkpush', {
    reference: 'MLT-90001',
    phone: '0712 345 678'
  });

  assert.equal(pushResponse.status, 202);
  assert.equal(pushResponse.body.status, 'pending');
  assert.equal(darajaRequests[0].url, 'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials');
  const stkRequest = darajaRequests[1];
  const stkPayload = JSON.parse(stkRequest.options.body);
  assert.equal(stkPayload.PhoneNumber, '254712345678');
  assert.equal(new URL(stkPayload.CallBackURL).searchParams.get('token'), 'a'.repeat(64));

  const callbackResponse = await postJson('/api/mpesa/callback?token=' + 'a'.repeat(64), {
    Body: {
      stkCallback: {
        CheckoutRequestID: 'ws_CO_test_1',
        ResultCode: 0,
        ResultDesc: 'The service request is successful',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: amount },
            { Name: 'MpesaReceiptNumber', Value: 'TEST123456' },
            { Name: 'PhoneNumber', Value: 254712345678 }
          ]
        }
      }
    }
  });

  assert.equal(callbackResponse.status, 200);
  assert.equal(db.prepare("SELECT status FROM bookings WHERE reference = 'MLT-90001'").get().status, 'paid');
  const payment = db.prepare(`
    SELECT status, result_code, mpesa_receipt_number
    FROM mpesa_transactions WHERE checkout_request_id = 'ws_CO_test_1'
  `).get();
  assert.deepEqual(payment, { status: 'paid', result_code: 0, mpesa_receipt_number: 'TEST123456' });
});

test('rejects invalid payment input and callbacks with the wrong token', async () => {
  const invalidPhone = await postJson('/api/mpesa/stkpush', {
    reference: 'MLT-90001',
    phone: '+1 555 555 5555'
  });
  const invalidCallback = await postJson('/api/mpesa/callback?token=wrong', {
    Body: { stkCallback: { CheckoutRequestID: 'unknown', ResultCode: 0 } }
  });

  assert.equal(invalidPhone.status, 400);
  assert.equal(invalidCallback.status, 403);
});

test('records an unsuccessful Daraja callback without marking the booking paid', async () => {
  createBooking('MLT-90002');
  const pushResponse = await postJson('/api/mpesa/stkpush', {
    reference: 'MLT-90002',
    phone: '0712345678'
  });
  assert.equal(pushResponse.status, 202);

  const callbackResponse = await postJson('/api/mpesa/callback?token=' + 'a'.repeat(64), {
    Body: {
      stkCallback: {
        CheckoutRequestID: 'ws_CO_test_2',
        ResultCode: 1032,
        ResultDesc: 'Request cancelled by user'
      }
    }
  });

  assert.equal(callbackResponse.status, 200);
  assert.equal(db.prepare("SELECT status FROM bookings WHERE reference = 'MLT-90002'").get().status, 'pending');
  assert.equal(db.prepare(`
    SELECT status, result_code FROM mpesa_transactions WHERE checkout_request_id = 'ws_CO_test_2'
  `).get().status, 'failed');
});

test('does not mark a successful callback paid when its amount does not match', async () => {
  createBooking('MLT-90003');
  const amount = db.prepare("SELECT total FROM bookings WHERE reference = 'MLT-90003'").get().total;
  const pushResponse = await postJson('/api/mpesa/stkpush', {
    reference: 'MLT-90003',
    phone: '0712345678'
  });
  assert.equal(pushResponse.status, 202);

  await postJson('/api/mpesa/callback?token=' + 'a'.repeat(64), {
    Body: {
      stkCallback: {
        CheckoutRequestID: 'ws_CO_test_3',
        ResultCode: 0,
        ResultDesc: 'Payment accepted',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: amount + 1 },
            { Name: 'MpesaReceiptNumber', Value: 'TEST123457' },
            { Name: 'PhoneNumber', Value: 254712345678 }
          ]
        }
      }
    }
  });

  assert.equal(db.prepare("SELECT status FROM bookings WHERE reference = 'MLT-90003'").get().status, 'pending');
  assert.equal(db.prepare(`
    SELECT status FROM mpesa_transactions WHERE checkout_request_id = 'ws_CO_test_3'
  `).get().status, 'failed');
});
