const path = require('path');
const fs = require('fs');
const router = require('express').Router();
const {requestHandler} = require("../../../../shared/http/reqHandler");
const authService = require('../../../../auth/auth.service');
const AppError = require('../../../../shared/errors/AppError');
const clientService = require('./client.service');
const prisma = require('../../../../shared/prisma/prisma');
const { uploadImage } = require('../../../../shared/files/multerUploader');

const {
    fetchAllData,
    fetchById
} = require("../../../../shared/helpers/masterCreator")({table:'MST_GBL_Client'})

/**
 * @swagger
 * components:
 *   schemas:
 *     Client:
 *       type: object
 *       required:
 *         - name
 *         - mobile
 *         - email
 *       properties:
 *         id:
 *           type: integer
 *         shipperId:
 *           type: string
 *           format: uuid
 *           nullable: true
 *           description: Associated Shipper ID from Shipper Master
 *         shipperTypeId:
 *           type: string
 *           format: uuid
 *           nullable: true
 *           description: Associated Shipper Type ID from Quick Code Master (codeType ShipperType)
 *         name:
 *           type: string
 *         mobile:
 *           type: string
 *         email:
 *           type: string
 *         logo:
 *           type: string
 *           nullable: true
 *         active:
 *           type: boolean
 *           default: true
 *         cityId:
 *           type: integer
 *           nullable: true
 *         createdBy:
 *           type: string
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updateBy:
 *           type: string
 *         updateAt:
 *           type: string
 *           format: date-time
 *       example:
 *         name: ABC Pvt Ltd
 *         mobile: "9876543210"
 *         email: abc@example.com
 *         logo: logo.png
 *         active: true
 *         cityId: 5
 *         createdBy: Admin
 *         createdAt: "2025-04-17T10:30:00"
 *         updateBy: Admin
 *         updateAt: "2025-04-17T12:45:00"
 *
 *     ClientCreate:
 *       type: object
 *       required:
 *         - name
 *         - mobile
 *         - email
 *         - roleId
 *         - components
 *       properties:
 *         shipperId:
 *           type: string
 *           format: uuid
 *           description: Associated Shipper ID from Shipper Master. When provided, client name automatically syncs with the Shipper company name.
 *         shipperTypeId:
 *           type: string
 *           format: uuid
 *           nullable: true
 *           description: Associated Shipper Type ID from Quick Code Master (codeType ShipperType)
 *         name:
 *           type: string
 *         mobile:
 *           type: string
 *         email:
 *           type: string
 *         roleId:
 *           type: string
 *           description: Assigned role ID for the client (references MST_GBL_Role)
 *         clientAdminRoleId:
 *           type: string
 *           nullable: true
 *           description: Alias for roleId
 *         defaultRoleId:
 *           type: string
 *           nullable: true
 *           description: Alias for roleId
 *         components:
 *           type: array
 *           items:
 *             type: object
 *             required: [componentId, actions]
 *             properties:
 *               componentId:
 *                 type: string
 *               actions:
 *                 type: array
 *                 items:
 *                   type: string
 *       example:
 *         name: ABC Pvt Ltd
 *         mobile: "9876543210"
 *         email: abc@example.com
 *         roleId: "role-uuid"
 *         components:
 *           - componentId: "component-id"
 *             actions: ["VIEW", "ADD"]
 *
 *     ClientUpdate:
 *       type: object
 *       required:
 *         - name
 *         - mobile
 *         - email
 *       properties:
 *         shipperId:
 *           type: string
 *           format: uuid
 *           description: Associated Shipper ID from Shipper Master. When provided, client name automatically syncs with the Shipper company name.
 *         shipperTypeId:
 *           type: string
 *           format: uuid
 *           nullable: true
 *           description: Associated Shipper Type ID from Quick Code Master (codeType ShipperType)
 *         name:
 *           type: string
 *         mobile:
 *           type: string
 *         email:
 *           type: string
 *         roleId:
 *           type: string
 *           description: Updated role ID for the client (references MST_GBL_Role)
 *         clientAdminRoleId:
 *           type: string
 *           description: Alias for roleId
 *         defaultRoleId:
 *           type: string
 *           description: Alias for roleId
 *         components:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               componentId:
 *                 type: string
 *               actions:
 *                 type: array
 *                 items:
 *                   type: string
 *       example:
 *         name: XYZ Pvt Ltd
 *         mobile: "9876543211"
 *         email: xyz@example.com
 *         roleId: "role-uuid"
 *         components:
 *           - componentId: "component-id"
 *             actions: ["VIEW"]
 *
 *     ClientActiveInactiveRequest:
 *       type: object
 *       required:
 *         - isActive
 *       properties:
 *         isActive:
 *           type: boolean
 *           description: true to activate the client, false to deactivate it.
 *         reason:
 *           type: string
 *           nullable: true
 *           description: Optional reason for the status change.
 *         remark:
 *           type: string
 *           nullable: true
 *           description: Optional remark for audit history.
 *       example:
 *         isActive: false
 *         reason: "Commercial hold"
 *         remark: "Temporarily disabled by Super Admin"
 *
 *     ClientActiveInactiveHistorySearch:
 *       type: object
 *       properties:
 *         page:
 *           type: integer
 *           example: 1
 *         limit:
 *           type: integer
 *           example: 50
 */

/**
 * @swagger
 * tags:
 *   - name: Client
 *     description: Client management operations
 */

/**
 * @swagger
 * paths:
 *   /client/search-client:
 *     post:
 *       summary: Get all clients
 *       tags: [Client]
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
 *               type: object
 *               properties:
 *                 page:
 *                   type: integer
 *                   example: 1
 *                 limit:
 *                   type: integer
 *                   example: 50
 *                 sortBy:
 *                   type: string
 *                   example: createdAt
 *                 sortOrder:
 *                   type: string
 *                   enum: [asc, desc]
 *                   example: desc
 *                 search:
 *                   type: object
 *                   additionalProperties:
 *                     type: string
 *                   example:
 *                     name: "Karnataka"
 *                 filters:
 *                   type: object
 *                   additionalProperties: true
 *                   example:
 *                     isActive: true
 *                     createdAt: ["2024-01-01", "2025-01-01"]
 *                 include:
 *                   type: object
 *                   additionalProperties: true
 *                   example:
 *                     country: true
 *                 select:
 *                   type: object
 *                   additionalProperties:
 *                     type: boolean
 *                   example:
 *                     id: true
 *                     name: true
 *       responses:
 *         200:
 *           description: List of clients
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     type: array
 *                     items:
 *                       $ref: '#/components/schemas/Client'
 *         401:
 *           description: Unauthorized
 *
 *   /client/details-client/{id}:
 *     post:
 *       summary: Get client by ID
 *       tags: [Client]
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
 *           description: Client ID
 *       responses:
 *         200:
 *           description: Client details
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/Client'
 *         401:
 *           description: Unauthorized
 *
 *   /client/update-client/{id}:
 *     put:
 *       summary: Update client by ID
 *       tags: [Client]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: Client ID
 *           schema:
 *             type: string
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ClientUpdate'
 *       responses:
 *         200:
 *           description: Client updated successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/Client'
 *         401:
 *           description: Unauthorized
 *
 *   /client/add-Client:
 *     post:
 *       summary: Add a new client
 *       tags: [Client]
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
 *               $ref: '#/components/schemas/ClientCreate'
 *       responses:
 *         201:
 *           description: Client created successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/Client'
 *         401:
 *           description: Unauthorized
 *
 *   /client/active-inactive-client/{id}:
 *     put:
 *       summary: Activate or deactivate a client
 *       tags: [Client]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: Client UUID
 *           schema:
 *             type: string
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ClientActiveInactiveRequest'
 *       responses:
 *         200:
 *           description: Client active status updated successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   message:
 *                     type: string
 *                     example: Client deactivated successfully
 *                   data:
 *                     $ref: '#/components/schemas/Client'
 *         400:
 *           description: Invalid request body
 *         401:
 *           description: Unauthorized
 *         403:
 *           description: Forbidden
 *         404:
 *           description: Client not found
 *
 *   /client/active-inactive-history/{id}:
 *     post:
 *       summary: Get client active/inactive history
 *       tags: [Client]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: Client UUID
 *           schema:
 *             type: string
 *       requestBody:
 *         required: false
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ClientActiveInactiveHistorySearch'
 *       responses:
 *         200:
 *           description: Client active/inactive history loaded successfully
 *         401:
 *           description: Unauthorized
 *         403:
 *           description: Forbidden
 *         404:
 *           description: Client not found
 */

/**
 * @swagger
 * /client/upload-logo/{id}:
 *   put:
 *     summary: Upload client logo
 *     tags: [Client]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Logo uploaded successfully
 */

/**
 * @swagger
 * /client/logo-signed-url:
 *   get:
 *     summary: Get signed URL for client logo
 *     tags: [Client]
 *     parameters:
 *       - in: query
 *         name: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Signed URL generated
 */

router.all('*',authService.validate);

router.post('/search-client', requestHandler(async (req) => {
    if (req.user.role !== "Super Admin" && req.user.role !== "SUPERADMIN" && req.user.isSuperAdmin !== true && req.user.clientId !== 1000 && req.user.clientId !== 1001) {
        req.body.clientId = req.user.clientId;
    }

    if (!req.body.include && !req.body.select) {
        req.body.include = {
            shipper: {
                select: { id: true, companyName: true, cin: true, isActive: true }
            },
            shipperType: {
                select: { id: true, codeValue: true, description: true }
            }
        };
    }

    const result = await fetchAllData(req);
    const clients = result?.data?.data || [];

    if (!clients.length) {
        return result;
    }

    const clientIds = [...new Set(clients.map((item) => item.clientId).filter((item) => item !== undefined && item !== null))];

    // Query roleId directly from MST_GBL_Client table
    const clientRoleRows = await prisma.$queryRawUnsafe(
        `SELECT "clientId", "roleId" FROM "MST_GBL_Client" WHERE "clientId" IN (${clientIds.map((_, i) => `$${i + 1}`).join(', ')})`,
        ...clientIds
    );
    const roleIdByClientId = new Map();
    for (const row of clientRoleRows) {
        if (row.roleId) {
            roleIdByClientId.set(row.clientId, row.roleId);
        }
    }

    // Fallback: For any clients where roleId was null, check admin user's defaultRoleId
    const remainingClientIds = clientIds.filter((id) => !roleIdByClientId.has(id));
    if (remainingClientIds.length > 0) {
        const adminUsers = await prisma.MST_ADM_User.findMany({
            where: {
                clientId: { in: remainingClientIds },
                OR: [
                    { isAdmin: true },
                    { userId: { in: remainingClientIds.map(String) } },
                    { role: "ADMIN" }
                ],
                deleted: false,
            },
            select: {
                id: true,
                clientId: true,
                defaultRoleId: true,
                createdAt: true,
            },
            orderBy: {
                createdAt: 'asc',
            },
        });

        for (const item of adminUsers) {
            if (!roleIdByClientId.has(item.clientId) && item.defaultRoleId) {
                roleIdByClientId.set(item.clientId, item.defaultRoleId);
            }
        }
    }

    result.data.data = clients.map((item) => {
        const assignedRole = roleIdByClientId.get(item.clientId) || item.roleId || null;
        return {
            ...item,
            roleId: assignedRole,
            clientAdminRoleId: assignedRole,
        };
    });

    return result;
}));

router.post('/details-client/:id' ,  requestHandler(async (req, res, next) => {
    if(req.user.role !== "Super Admin" && req.user.role !== "SUPERADMIN" && req.user.isSuperAdmin !== true && req.user.clientId !== 1000 && req.user.clientId !== 1001){
        req.body.clientId = req.user.clientId;
    }
    if (!req.body.include && !req.body.select) {
        req.body.include = {
            shipper: {
                select: { id: true, companyName: true, cin: true, isActive: true }
            },
            shipperType: {
                select: { id: true, codeValue: true, description: true }
            }
        };
    }
    const result = await fetchById(req, res, next);
    const clientData = result?.data;
    if (clientData && clientData.clientId) {
        const clientRoleRows = await prisma.$queryRawUnsafe(
            `SELECT "roleId" FROM "MST_GBL_Client" WHERE "clientId" = $1 LIMIT 1`,
            clientData.clientId
        );
        let assignedRole = clientRoleRows[0]?.roleId || clientData.roleId;

        if (!assignedRole) {
            const adminUser = await prisma.MST_ADM_User.findFirst({
                where: {
                    clientId: clientData.clientId,
                    OR: [
                        { isAdmin: true },
                        { userId: String(clientData.clientId) },
                        { role: "ADMIN" }
                    ],
                    deleted: false,
                },
                select: { defaultRoleId: true },
                orderBy: { createdAt: 'asc' },
            });
            assignedRole = adminUser?.defaultRoleId || null;
        }

        clientData.roleId = assignedRole;
        clientData.clientAdminRoleId = assignedRole;
    }
    return result;
}));

router.put('/update-client/:id', requestHandler(async (req) => {
    req.body.updatedById = req.user.id;
    if (req.body.shipperId) {
        const shipper = await prisma.MST_GBL_Shipper.findFirst({
            where: { id: req.body.shipperId, deleted: false },
            select: { id: true, companyName: true }
        });
        if (!shipper) {
            throw AppError.badRequest(`Invalid shipperId: ${req.body.shipperId}. Shipper not found.`);
        }
        req.body.name = shipper.companyName;
    }
    return await clientService.updateClient(req.params.id, req.body, req.user);
}));

router.put('/active-inactive-client/:id', requestHandler(async (req) => {
    const { isActive, reason, remark } = req.body || {};

    if (typeof isActive !== 'boolean') {
        throw AppError.badRequest('isActive must be a boolean');
    }

    if (reason !== undefined && reason !== null && typeof reason !== 'string') {
        throw AppError.badRequest('reason must be a string');
    }

    if (remark !== undefined && remark !== null && typeof remark !== 'string') {
        throw AppError.badRequest('remark must be a string');
    }

    const updatedClient = await clientService.setClientActiveStatus(req.params.id, isActive, req.user, {
        reason,
        remark,
    });

    return {
        message: `Client ${isActive ? 'activated' : 'deactivated'} successfully`,
        data: updatedClient,
    };
}));

router.post('/active-inactive-history/:id', requestHandler(async (req) => {
    if (req.user.role !== "Super Admin" && req.user.role !== "SUPERADMIN" && req.user.isSuperAdmin !== true && req.user.clientId !== 1000 && req.user.clientId !== 1001) {
        throw AppError.forbidden("You don't have permission to view client active status history.");
    }

    return clientService.getClientActiveInactiveHistory(req.params.id, req.body || {});
}));

router.post('/add-Client', requestHandler(
    async (req) => {

        let {body} = req;
        body.createdById = req.user.id;

        if(req.user.role !== "Super Admin" && req.user.role !== "SUPERADMIN" && req.user.isSuperAdmin !== true && req.user.clientId !== 1000 && req.user.clientId !== 1001){
            throw AppError.forbidden("You don't have permission to perform this action.");
        }
        if (!body.roleId && !body.clientAdminRoleId && !body.defaultRoleId) {
            throw AppError.badRequest("roleId is required");
        }
        if (body.shipperId) {
            const shipper = await prisma.MST_GBL_Shipper.findFirst({
                where: { id: body.shipperId, deleted: false },
                select: { id: true, companyName: true }
            });
            if (!shipper) {
                throw AppError.badRequest(`Invalid shipperId: ${body.shipperId}. Shipper not found.`);
            }
            body.name = shipper.companyName;
        }
        if (!body.name || !body.email || !body.mobile) {
            throw AppError.badRequest("Name, email and mobile are required");
        }
        if (!body.email.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) {
            throw AppError.badRequest("Invalid email format");
        }
        return await clientService.addClient(body);
    }
));

router.put('/upload-logo/:id', uploadImage.single('file'), requestHandler(async (req) => {
    const client = await prisma.MST_GBL_Client.findUnique({
        where: { id: req.params.id },
        select: { id: true, logo: true },
    });

    if (!client) throw AppError.notFound('Client not found');

    const file = req.file;
    if (!file) throw AppError.badRequest('No file uploaded');

    const relativePath = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const logoUrl = `/${relativePath}`;

    // Clean up old local logo file if exists and different
    if (client.logo && (client.logo.startsWith('/uploads/') || client.logo.startsWith('uploads/'))) {
        const oldRelative = client.logo.replace(/^\/+/, '');
        if (oldRelative !== relativePath) {
            const oldFullPath = path.resolve(process.cwd(), oldRelative);
            if (fs.existsSync(oldFullPath) && fs.statSync(oldFullPath).isFile()) {
                try {
                    fs.unlinkSync(oldFullPath);
                } catch (_) {
                    // Ignore error on deleting old logo
                }
            }
        }
    }

    await prisma.MST_GBL_Client.update({
        where: { id: req.params.id },
        data: { logo: logoUrl, updateBy: req.user?.id || null, updateAt: new Date() },
    });

    return {
        message: 'Logo uploaded successfully',
        data: {
            logo: logoUrl,
            publicUrl: logoUrl,
            signedUrl: logoUrl,
            filePath: relativePath,
        },
    };
}));

router.get('/logo-signed-url', requestHandler(async (req) => {
    const filePath = req.query.path;
    if (!filePath || filePath === 'null' || filePath === 'undefined') {
        throw AppError.badRequest('Missing file path');
    }

    const cleanPath = filePath.replace(/\\/g, '/').trim();
    if (/^https?:\/\//i.test(cleanPath)) {
        return { data: { signedUrl: cleanPath, url: cleanPath } };
    }

    const relativeUrl = cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
    return { data: { signedUrl: relativeUrl, url: relativeUrl } };
}));

module.exports = router;



