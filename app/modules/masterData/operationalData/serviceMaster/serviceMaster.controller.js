const router = require('express').Router();
const {requestHandler} = require("../../../../shared/http/reqHandler");
const authService = require("../../../../auth/auth.service");
const commonUtil = require("../../../../shared/helpers/commonUtil");
const prisma = require("../../../../shared/prisma/prisma");
const AppError = require("../../../../shared/errors/AppError");

const {
    fetchAllData,
    fetchById,
    addData,
    updateData,
    softDeleteData
} = require("../../../../shared/helpers/masterCreator")({table:'MST_OPS_Service'})

/**
 * @swagger
 * components:
 *   schemas:
 *     ServiceBase:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           description: The unique identifier for the service Master
 *         serviceNameId:
 *           type: string
 *           description: The id of General Code (service name)
 *         serviceCode:
 *           type: string
 *           description: The auto-generated service code
 *         nameCode:
 *           type: string
 *           description: Service name code
 *         description:
 *           type: string
 *         cnTypeId:
 *           type: string
 *           description: The id of General Code (CN type)
 *         clientId:
 *           type: integer
 *           description: The client ID
 *         createdBy:
 *           type: string
 *           description: Who created the Service
 *         createdAt:
 *           type: string
 *           format: date-time
 *           description: The timestamp when the service was created
 *         updateBy:
 *           type: string
 *           description: Who updated the service
 *         updateAt:
 *           type: string
 *           format: date-time
 *           description: The timestamp when the Service was last updated
 *       example:
 *         id: "uuid-1234"
 *         serviceNameId: "ebc61681-d2a4-4e5c-9b03-29e5af7c5edf"
 *         serviceCode: "SRV0001"
 *         nameCode: "Transportation (SRV0001)"
 *         cnTypeId: "ebc61681-d2a4-4e5c-9b03-29e5af7c5ed0"
 *         description: "Door-to-door delivery with real-time tracking"
 *         clientId: 1000
 *         createdBy: "Super Admin"
 *         createdAt: "2023-01-01T00:00:00Z"
 *         updateBy: "Admin"
 *         updateAt: "2023-01-01T12:00:00Z"
 *
 *     ServiceCreate:
 *       type: object
 *       required:
 *         - serviceNameId
 *       properties:
 *         serviceNameId:
 *           type: string
 *           description: The id of General Code for service name
 *         description:
 *           type: string
 *           description: Description of the service
 *         cnTypeId:
 *           type: string
 *           description: General Code ID for CN type
 *       example:
 *           serviceNameId: "ebc61681-d2a4-4e5c-9b03-29e5af7c5edf"
 *           cnTypeId: "ebc61681-d2a4-4e5c-9b03-29e5af7c5ed0"
 *           description: "Door-to-door delivery with real-time tracking"
 *     ServiceUpdate:
 *       type: object
 *       properties:
 *         serviceNameId:
 *           type: string
 *           description: The id of General Code for service name
 *         description:
 *           type: string
 *           description: Description of the service
 *         cnTypeId:
 *           type: string
 *           description: General Code ID for CN type
 *       example:
 *           serviceNameId: "ebc61681-d2a4-4e5c-9b03-29e5af7c5edf"
 *           cnTypeId: "ebc61681-d2a4-4e5c-9b03-29e5af7c5ed0"
 *           description: "Door-to-door delivery with real-time tracking"
 */

/**
 * @swagger
 * tags:
 *   name: ServiceMaster
 *   description: ServiceMaster management
 */

/**
 * @swagger
 * paths:
 *   /service/search-service:
 *     post:
 *       summary: Get all services
 *       tags: [ServiceMaster]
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
 *           description: List of services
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
 *                       $ref: '#/components/schemas/ServiceBase'
 *         401:
 *           description: Unauthorized
 *
 *   /service/details-service/{id}:
 *     post:
 *       summary: Get service by ID
 *       tags: [ServiceMaster]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: service ID
 *           schema:
 *             type: string
 *       responses:
 *         200:
 *           description: service details
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/ServiceBase'
 *         401:
 *           description: Unauthorized
 *
 *   /service/add-service:
 *     post:
 *       summary: Add a new service
 *       tags: [ServiceMaster]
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
 *               $ref: '#/components/schemas/ServiceCreate'
 *       responses:
 *         201:
 *           description: services created successful
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/ServiceBase'
 *         401:
 *           description: Unauthorized
 *
 *   /service/update-service/{id}:
 *     put:
 *       summary: Update services by ID
 *       tags: [ServiceMaster]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: service ID
 *           schema:
 *             type: string
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ServiceUpdate'
 *       responses:
 *         200:
 *           description: service updated successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/ServiceBase'
 *         401:
 *           description: Unauthorized
 *
 *   /service/delete-service/{id}:
 *     delete:
 *       summary: Soft delete services by ID
 *       tags: [ServiceMaster]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: false
 *           schema:
 *             type: string
 *       requestBody:
 *         required: false
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                   description: Single record ID. Optional when id is passed in path.
 *                 ids:
 *                   type: array
 *                   description: Multiple record IDs for bulk soft delete.
 *                   items:
 *                     type: string
 *               example:
 *                 ids:
 *                   - "uuid-1"
 *                   - "uuid-2"
 *       responses:
 *         200:
 *           description: service deleted successful
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/ServiceBase'
 *         401:
 *           description: Unauthorized
 */


const scopeServiceAccess = (req) => {
    req.body = req.body || {};
    const role = String(req.user?.role || '').trim().toLowerCase();
    const clientId = Number(req.user?.clientId);
    const isSuperAdminOr1001 = role === 'super admin' || role === 'superadmin' || req.user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;

    if (!isSuperAdminOr1001) {
        req.body.clientId = [req.user.clientId, 1000];
        req.body.companyId = [req.headers['company'] || req.headers['companyid'], ''];
    } else {
        req.user = req.user || {};
        req.user.isSuperAdmin = true;
        if (req.body.filters?.clientId !== undefined) {
            req.body.clientId = req.body.filters.clientId;
        } else {
            delete req.body.clientId;
        }
        if (req.body.filters?.companyId !== undefined) {
            req.body.companyId = req.body.filters.companyId;
        } else {
            req.body.companyId = [];
        }
    }
};

const isSuperAdminUser = (user) => {
    const role = String(user?.role || '').trim().toLowerCase();
    const clientId = Number(user?.clientId);
    return role === 'super admin' || role === 'superadmin' || user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;
};

router.all('*', authService.validate);

router.post('/search-service', (req, res, next) => {
    scopeServiceAccess(req);
    return requestHandler(fetchAllData)(req, res, next);
});

router.post('/details-service/:id', (req, res, next) => {
    scopeServiceAccess(req);
    return requestHandler(fetchById)(req, res, next);
});

router.post('/add-service', async (req, res, next) => {
    try {
        if (!isSuperAdminUser(req.user)) {
            throw AppError.forbidden('Only Super Admin can create service.');
        }

        req.body = req.body || {};
        req.body.clientId = 1000;
        req.body.companyId = req.headers['company'] || req.headers['companyid'] || req.body.companyId || null;

        if (!req.body.serviceNameId) {
            throw AppError.badRequest('serviceNameId is required');
        }
        const serviceName = await prisma.MST_GBL_GeneralCode.findFirst({ where: { id: req.body.serviceNameId } });
        if (!serviceName) {
            throw AppError.badRequest('Service name not found in General Code');
        }

        req.body.serviceCode = await commonUtil.autoGenerateCode('MST_OPS_Service', 'SRV', 'serviceCode', 1000, req.body.companyId);
        req.body.nameCode = serviceName.codeValue + " (" + req.body.serviceCode + ")";
        return requestHandler(addData)(req, res, next);
    } catch (err) {
        next(err);
    }
});

router.put('/update-service/:id', async (req, res, next) => {
    try {
        if (!isSuperAdminUser(req.user)) {
            throw AppError.forbidden('Only Super Admin can update service.');
        }

        req.body = req.body || {};
        req.body.clientId = 1000;

        const existing = await prisma.MST_OPS_Service.findUnique({ where: { id: req.params.id } });
        if (!existing) {
            throw AppError.notFound('Service not found');
        }
        const serviceNameId = req.body.serviceNameId || existing.serviceNameId;
        const serviceName = await prisma.MST_GBL_GeneralCode.findFirst({ where: { id: serviceNameId } });
        if (!serviceName) {
            throw AppError.badRequest('Service name not found in General Code');
        }
        const serviceCode = existing.serviceCode || await commonUtil.autoGenerateCode('MST_OPS_Service', 'SRV', 'serviceCode', 1000, req.body.companyId || existing.companyId);
        req.body.serviceCode = serviceCode;
        req.body.nameCode = serviceName.codeValue + " (" + req.body.serviceCode + ")";
        return requestHandler(updateData)(req, res, next);
    } catch (err) {
        next(err);
    }
});

router.delete('/delete-service/:id?', (req, res, next) => {
    if (!isSuperAdminUser(req.user)) {
        return next(AppError.forbidden('Only Super Admin can delete service.'));
    }
    return requestHandler(softDeleteData)(req, res, next);
});

module.exports = router;
