const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const sharp = require('sharp');

const uploadDirectory = path.join(__dirname, 'public', 'uploads');
const allowedTypes = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp']
};
const extensionsByFormat = { jpeg: 'jpg', png: 'png', webp: 'webp' };

class UploadError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 11 },
  fileFilter(req, file, callback) {
    const extensions = allowedTypes[file.mimetype];
    const extension = path.extname(file.originalname).toLowerCase();
    if (!extensions || !extensions.includes(extension)) {
      return callback(new UploadError('Only JPG, PNG, and WebP image files are accepted.'));
    }
    callback(null, true);
  }
});

async function saveImage(file) {
  let metadata;
  try {
    metadata = await sharp(file.buffer, { limitInputPixels: 40000000 }).metadata();
  } catch (error) {
    throw new UploadError('The uploaded file is not a valid supported image.');
  }
  const extension = extensionsByFormat[metadata.format];
  if (!extension) throw new UploadError('Only JPG, PNG, and WebP image files are accepted.');

  const expectedMime = metadata.format === 'jpeg' ? 'image/jpeg' : `image/${metadata.format}`;
  if (file.mimetype !== expectedMime) {
    throw new UploadError('The image content does not match its file type.');
  }

  const id = crypto.randomUUID();
  const filename = `${id}.${extension}`;
  const outputPath = path.join(uploadDirectory, filename);
  const image = sharp(file.buffer, { limitInputPixels: 40000000 })
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true });

  if (metadata.format === 'jpeg') image.jpeg({ quality: 82, mozjpeg: true });
  else if (metadata.format === 'png') image.png({ compressionLevel: 9 });
  else image.webp({ quality: 82 });

  const output = await image.toBuffer();
  await fs.promises.mkdir(uploadDirectory, { recursive: true });
  await fs.promises.writeFile(outputPath, output, { flag: 'wx' });
  return `/uploads/${filename}`;
}

async function saveImages(files) {
  const saved = [];
  try {
    for (const file of files) saved.push(await saveImage(file));
    return saved;
  } catch (error) {
    for (const imagePath of saved) removeImage(imagePath);
    throw error;
  }
}

function removeImage(imagePath) {
  if (typeof imagePath !== 'string' || !/^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(imagePath)) return;
  try {
    fs.unlinkSync(path.join(uploadDirectory, path.basename(imagePath)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  UploadError,
  removeImage,
  saveImages,
  upload
};
