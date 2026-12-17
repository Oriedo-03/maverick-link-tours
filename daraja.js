const crypto = require('crypto');

const SANDBOX_URL = 'https://sandbox.safaricom.co.ke';
const PRODUCTION_URL = 'https://api.safaricom.co.ke';

function normalizeMpesaPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  let local = digits;

  if (digits.startsWith('254')) {
    local = digits.slice(3);
  } else if (digits.startsWith('0')) {
    local = digits.slice(1);
  }

  return /^7\d{8}$/.test(local) ? `254${local}` : '';
}

function readDarajaConfiguration() {
  const environment = process.env.MPESA_ENV || 'sandbox';
  if (environment !== 'sandbox' && environment !== 'production') {
    throw new Error('MPESA_ENV must be sandbox or production.');
  }

  const consumerKey = process.env.MPESA_CONSUMER_KEY || '';
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET || '';
  const shortcode = process.env.MPESA_SHORTCODE || '';
  const transactionType = process.env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline';
  const passkey = process.env.MPESA_PASSKEY || '';
  const callbackToken = process.env.MPESA_CALLBACK_TOKEN || '';
 if (!consumerKey || !consumerSecret || !/^\d{5,6}$/.test(shortcode) ||
    !passkey || callbackToken.length < 32 || callbackToken.startsWith('replace-with-') ||
    !['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'].includes(transactionType)) {
    throw new Error('Daraja credentials, shortcode, passkey, and a strong callback token are required.');
  }

  let callbackUrl;
  try {
    callbackUrl = new URL(process.env.MPESA_CALLBACK_URL || '');
  } catch (error) {
    throw new Error('MPESA_CALLBACK_URL must be a public HTTPS URL ending in /api/mpesa/callback.');
  }
  if (callbackUrl.protocol !== 'https:' || callbackUrl.pathname !== '/api/mpesa/callback' ||
      callbackUrl.username || callbackUrl.password || callbackUrl.hash) {
    throw new Error('MPESA_CALLBACK_URL must be a public HTTPS URL ending in /api/mpesa/callback.');
  }
  callbackUrl.searchParams.set('token', callbackToken);

  return {
    environment,
    baseUrl: environment === 'production' ? PRODUCTION_URL : SANDBOX_URL,
    consumerKey,
    consumerSecret,
    shortcode,
    transactionType,
    passkey,
    callbackToken,
    callbackUrl: callbackUrl.toString()
  };
}

function callbackTokenMatches(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') return false;
  const candidateBuffer = Buffer.from(candidate);
  const expectedBuffer = Buffer.from(expected);
  return candidateBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(candidateBuffer, expectedBuffer);
}

function darajaTimestamp(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).reduce((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}`;
}

async function fetchJson(url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) });
  } catch (error) {
    throw new Error('Could not connect to the Daraja service.');
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    throw new Error('The Daraja service returned an invalid response.');
  }
  if (!response.ok) {
    const detail = body.errorMessage || body.error_description || `HTTP ${response.status}`;
    throw new Error(`Daraja request failed: ${String(detail).slice(0, 300)}`);
  }
  return body;
}

async function requestStkPush(configuration, booking, phone) {
  const tokenUrl = `${configuration.baseUrl}/oauth/v1/generate?grant_type=client_credentials`;
  const credentials = Buffer.from(`${configuration.consumerKey}:${configuration.consumerSecret}`).toString('base64');
  const tokenResponse = await fetchJson(tokenUrl, {
    headers: { Authorization: `Basic ${credentials}` }
  });
  if (typeof tokenResponse.access_token !== 'string' || !tokenResponse.access_token) {
    throw new Error('Daraja did not return an access token.');
  }

  const timestamp = darajaTimestamp(new Date());
  const password = Buffer.from(`${configuration.shortcode}${configuration.passkey}${timestamp}`).toString('base64');
  const body = await fetchJson(`${configuration.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenResponse.access_token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      BusinessShortCode: configuration.shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: configuration.transactionType,
      Amount: booking.total,
      PartyA: phone,
      PartyB: configuration.shortcode,
      PhoneNumber: phone,
      CallBackURL: configuration.callbackUrl,
      AccountReference: booking.reference,
      TransactionDesc: 'Tour payment'
    })
  });

  if (String(body.ResponseCode) !== '0' || !body.CheckoutRequestID ||
      !body.MerchantRequestID) {
    throw new Error(String(body.CustomerMessage || body.ResponseDescription || 'Daraja rejected the STK request.').slice(0, 300));
  }
  return body;
}

module.exports = {
  callbackTokenMatches,
  darajaTimestamp,
  normalizeMpesaPhone,
  readDarajaConfiguration,
  requestStkPush
};
