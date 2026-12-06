const path = require('path');
const fs = require('fs');

const logger = require('../logging/winstonLogger')('[LocalUploader]');
const AppError = require('../errors/AppError');
const config = require('../config/config');

const baseFolder = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(baseFolder)) {
    fs.mkdirSync(baseFolder, { recursive: true });
}

function cleanObjectKey(filePath) {
    if (!filePath || typeof filePath !== 'string') return '';
    let key = filePath.trim().replace(/\\/g, '/');

    // 1. Remove HTTP/HTTPS host prefix if present
    key = key.replace(/^https?:\/\/[^\/]+(?:\/api)?\//i, '');

    // 2. Remove gs://bucketName/ prefix or storage.googleapis.com
    key = key.replace(/^gs:\/\/[^\/]+\//i, '');
    key = key.replace(/^storage\.googleapis\.com\/[^\/]+\//i, '');

    // 3. Remove leading bucketName if present
    if (config.bucketName && key.startsWith(`${config.bucketName}/`)) {
        key = key.slice(config.bucketName.length + 1);
    }

    // 4. Remove leading slashes
    key = key.replace(/^\/+/, '');

    // 5. Remove leading 'uploads/' prefix to obtain path relative to uploads/
    if (key.startsWith('uploads/')) {
        key = key.slice('uploads/'.length);
    }

    key = key.replace(/^\/+/, '');
    key = key.replace(/\/+/g, '/');

    return key;
}

async function uploadToGCS(input, folder, options = {}) {
    const localFilePath = typeof input === 'string' ? input : (input?.path || input?.destination);
    if (!localFilePath || typeof localFilePath !== 'string') {
        throw AppError.badRequest('Invalid file path provided for upload');
    }

    const originalName = typeof input === 'object' ? input.originalname : null;
    const deleteLocal = options.deleteLocal !== false;
    const baseName = originalName || path.basename(localFilePath);
    const ext = path.extname(baseName);
    const rawName = path.basename(baseName, ext).replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniquePrefix = `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const fileName = `${uniquePrefix}_${rawName}${ext}`;

    const cleanFolder = (folder || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
    const targetDir = cleanFolder ? path.join(baseFolder, cleanFolder) : baseFolder;

    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }

    const targetFilePath = path.join(targetDir, fileName);

    if (fs.existsSync(localFilePath)) {
        const resolvedSource = path.resolve(localFilePath);
        const resolvedTarget = path.resolve(targetFilePath);

        if (resolvedSource !== resolvedTarget) {
            try {
                fs.copyFileSync(resolvedSource, resolvedTarget);
                if (deleteLocal && fs.existsSync(resolvedSource)) {
                    try { fs.unlinkSync(resolvedSource); } catch (_) {}
                }
            } catch (err) {
                logger.error(`Failed to copy file to local upload destination: ${err.message}`);
                throw AppError.internal('Failed to save file to local directory');
            }
        }
    } else if (typeof input === 'object' && input.buffer) {
        fs.writeFileSync(targetFilePath, input.buffer);
    } else {
        throw AppError.notFound(`Source file not found at: ${localFilePath}`);
    }

    const relativePath = cleanFolder ? `uploads/${cleanFolder}/${fileName}` : `uploads/${fileName}`;
    const webUrl = `/${relativePath}`;

    logger.info(`Uploaded to local directory: ${targetFilePath}`);

    return {
        fileName,
        gcsPath: webUrl,
        filePath: relativePath,
        signedUrl: webUrl,
        publicUrl: webUrl
    };
}

async function uploadMultipleToGCS(localFilePaths, folder) {
    if (!Array.isArray(localFilePaths)) {
        throw AppError.badRequest('localFilePaths must be an array of file paths');
    }

    return Promise.all(localFilePaths.map((item) => uploadToGCS(item, folder)));
}

async function generateSignedUrl(filePath, expiryMinutes = 7 * 24 * 60, options = {}) {
    if (!filePath || filePath === 'null' || filePath === 'undefined') return null;
    if (typeof filePath !== 'string') return null;

    let clean = filePath.trim().replace(/\\/g, '/');
    if (!clean) return null;

    if (/^https?:\/\//i.test(clean)) {
        return clean;
    }

    if (clean.startsWith('/uploads/') || clean.startsWith('/files/')) {
        return clean;
    }

    if (clean.startsWith('uploads/') || clean.startsWith('files/')) {
        return `/${clean}`;
    }

    const key = cleanObjectKey(clean);
    return `/uploads/${key}`;
}

async function deleteFromGCS(gcsFilePath) {
    if (!gcsFilePath) return { success: false, reason: 'INVALID_PATH' };
    try {
        let clean = String(gcsFilePath).trim().replace(/\\/g, '/');
        if (clean.startsWith('/')) clean = clean.slice(1);

        let fullPath;
        if (clean.startsWith('uploads/')) {
            fullPath = path.resolve(process.cwd(), clean);
        } else {
            const key = cleanObjectKey(clean);
            fullPath = path.resolve(baseFolder, key);
        }

        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            fs.unlinkSync(fullPath);
            logger.info(`Deleted local file: ${fullPath}`);
            return {
                success: true,
                gcsPath: clean,
                filePath: fullPath
            };
        }

        logger.warn(`Local file not found for delete: ${fullPath} (original: ${gcsFilePath})`);
        return { success: true, reason: 'NOT_FOUND' };
    } catch (error) {
        logger.error(`Local delete failed for ${gcsFilePath}: ${error.message}`);
        return {
            success: false,
            reason: 'ERROR',
            error: error.message
        };
    }
}

async function deleteMultipleFromGCS(gcsFilePaths) {
    if (!Array.isArray(gcsFilePaths)) {
        throw AppError.badRequest('gcsFilePaths must be an array');
    }

    return Promise.all(gcsFilePaths.map((filePath) => deleteFromGCS(filePath)));
}

module.exports = {
    uploadToGCS,
    generateSignedUrl,
    uploadMultipleToGCS,
    deleteFromGCS,
    deleteMultipleFromGCS
};
