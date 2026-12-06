const express = require('express');
const router = express.Router();
const { uploadImage } = require('../../../shared/files/multerUploader'); // import
const GCSUploader = require('../../../shared/files/GCSUploader');
const { buildDocumentFolder } = require('../../../shared/files/fileAttachmentService');
const prisma = require('../../../shared/prisma/prisma');
const { requestHandler } = require("../../../shared/http/reqHandler");
const AppError = require('../../../shared/errors/AppError');
const authService = require("../../../auth/auth.service");
const logger = require('../../../shared/logging/winstonLogger')('[DocumentController]');


/**
 * @swagger
 * components:
 *   schemas:
 *     Document:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           example: "uuid-document-id"
 *         referenceType:
 *           type: string
 *           example: "CustomerContract"
 *         referenceId:
 *           type: string
 *           example: "uuid-contract-id"
 *         documentType:
 *           type: string
 *           example: "CONTRACT_AGREEMENT"
 *         documentName:
 *           type: string
 *           example: "signed_contract.pdf"
 *         attachmentUrl:
 *           type: string
 *           example: "development/123/CustomerContract/CONTRACT_AGREEMENT/signed_contract.pdf"
 *         clientId:
 *           type: integer
 *           example: 1
 *         createdByRole:
 *           type: string
 *           example: "ADMIN"
 *         createdById:
 *           type: string
 *           example: "uuid-user-id"
 *         createdBy:
 *           type: string
 *           example: "John Doe"
 *         createdAt:
 *           type: string
 *           format: date-time
 *
 *     DocumentUploadResponse:
 *       type: object
 *       properties:
 *         message:
 *           type: string
 *           example: Documents uploaded successfully
 *         count:
 *           type: integer
 *           example: 2
 *         data:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               fileName:
 *                 type: string
 *               gcsPath:
 *                 type: string
 *
 *     DocumentDeleteRequest:
 *       type: object
 *       properties:
 *         documentIds:
 *           type: array
 *           items:
 *             type: string
 *           example:
 *             - "uuid-1"
 *             - "uuid-2"
 */

/**
 * @swagger
 * tags:
 *   name: Document
 *   description: Document upload and management
 */

/**
 * @swagger
 * paths:
 *   /document/upload:
 *     post:
 *       summary: Upload documents
 *       tags: [Document]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       requestBody:
 *         required: true
 *         content:
 *           multipart/form-data:
 *             schema:
 *               type: object
 *               required:
 *                 - referenceType
 *                 - referenceId
 *                 - documentType
 *                 - files
 *               properties:
 *                 referenceType:
 *                   type: string
 *                   example: CustomerContract
 *                 referenceId:
 *                   type: string
 *                   example: "uuid-contract-id"
 *                 documentType:
 *                   type: string
 *                   example: CONTRACT_AGREEMENT
 *                 files:
 *                   type: array
 *                   items:
 *                     type: string
 *                     format: binary
 *       responses:
 *         200:
 *           description: Documents uploaded successfully
 *           content:
 *             application/json:
 *               schema:
 *                 $ref: '#/components/schemas/DocumentUploadResponse'
 *         400:
 *           description: Validation error
 *         401:
 *           description: Unauthorized
 *
 *   /document/delete/{id}:
 *     put:
 *       summary: Delete a single document by ID
 *       tags: [Document]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           schema:
 *             type: string
 *           description: Document ID
 *       responses:
 *         200:
 *           description: Document deleted successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   message:
 *                     type: string
 *                     example: Document deleted successfully
 *                   documentId:
 *                     type: string
 *                     example: "uuid-document-id"
 *
 *   /document/delete:
 *     put:
 *       summary: Delete multiple documents
 *       tags: [Document]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/DocumentDeleteRequest'
 *       responses:
 *         200:
 *           description: Documents deleted successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   message:
 *                     type: string
 *                     example: Documents deleted successfully
 *                   deletedCount:
 *                     type: integer
 *                     example: 2
 *                   deletedIds:
 *                     type: array
 *                     items:
 *                       type: string
 */


router.all('*',authService.validate);

// ✅ Use uploadImage (same as working code), not upload
router.post('/upload', uploadImage.array('files'), requestHandler(async (req) => {
        const { referenceType, referenceId, documentType } = req.body;
        const clientId = req.user.clientId;
        const createdById = req.user.id;
        const createdByRole = req.user.role;

        if (!referenceType || !referenceId || !documentType) {
            throw AppError.badRequest('referenceType, referenceId, and documentType are required');
        }

        if (!req.files || req.files.length === 0) {
            throw AppError.badRequest('No files uploaded');
        }

        const folder = buildDocumentFolder({
            clientId,
            directory: referenceType,
            documentType,
        });

        // Upload all files to GCS
        const uploadedFiles = await GCSUploader.uploadMultipleToGCS(
            req.files.map((f) => f.path),
            folder
        );

        // Save metadata in DB
        const docsToCreate = uploadedFiles.map((file) => ({
            referenceType,
            referenceId,
            documentType,
            documentName: file.fileName,
            attachmentUrl: file.gcsPath,
            clientId,
            createdByRole,
            createdById,
            createdBy: req.user.name || null,
        }));

        const createdDocs = await prisma.MST_GBL_Document.createMany({
            data: docsToCreate,
        });

        return {
            message: 'Documents uploaded successfully',
            count: createdDocs.count,
            data: uploadedFiles,
        };
    })
);

// 🗑️ Delete document
router.put('/delete/:id?', requestHandler(async (req) => {
    const { id } = req.params;
    const { documentIds } = req.body;
    const clientId = req.user.clientId;

    // ---------- MULTI DELETE ----------
    if (!id) {
        if (!Array.isArray(documentIds) || documentIds.length === 0) {
            throw AppError.badRequest('documentIds must be a non-empty array');
        }

        const documents = await prisma.MST_GBL_Document.findMany({
            where: {
                id: { in: documentIds },
                clientId
            }
        });

        if (!documents.length) {
            throw AppError.notFound('No documents found');
        }

        // 1️⃣ Delete files from GCS (best effort, log warning if GCS permission denied)
        if (documents.length > 0) {
            try {
                await Promise.all(
                    documents
                        .filter(doc => doc.attachmentUrl)
                        .map(doc => GCSUploader.deleteFromGCS(doc.attachmentUrl).catch(e => {
                            logger.warn(`GCS delete failed for ${doc.attachmentUrl}: ${e.message}`);
                        }))
                );
            } catch (err) {
                logger.warn(`GCS delete error: ${err.message}`);
            }
        }

        // 2️⃣ Delete DB records from MST_GBL_Document
        const deletedIds = documents.map(d => d.id);

        await prisma.MST_GBL_Document.deleteMany({
            where: {
                id: { in: deletedIds },
                clientId
            }
        });

        return {
            message: 'Documents deleted successfully',
            deletedCount: deletedIds.length,
            deletedIds
        };
    }

    // ---------- SINGLE DELETE ----------
    const document = await prisma.MST_GBL_Document.findFirst({
        where: { id, clientId }
    });

    if (!document) {
        throw AppError.notFound('Document not found');
    }

    // 1️⃣ Delete file from GCS (best effort, log warning if GCS permission denied)
    if (document.attachmentUrl) {
        try {
            const deletionResult = await GCSUploader.deleteFromGCS(document.attachmentUrl);
            if (!deletionResult.success) {
                logger.warn(`GCS delete warning for ${document.attachmentUrl}: ${deletionResult.error || deletionResult.reason}`);
            }
        } catch (err) {
            logger.warn(`GCS delete failed for ${document.attachmentUrl}: ${err.message}`);
        }
    }

    // 2️⃣ Delete DB record from MST_GBL_Document
    await prisma.MST_GBL_Document.delete({
        where: { id }
    });

    return {
        message: 'Document deleted successfully',
        documentId: id
    };
}));


module.exports = router;

