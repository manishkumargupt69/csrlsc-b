const router = require('express').Router();
const {requestHandler} = require("../../../../shared/http/reqHandler");
const authService = require("../../../../auth/auth.service");
const prisma = require("../../../../shared/prisma/prisma");
const AppError = require("../../../../shared/errors/AppError");

const {
    fetchAllData,
    fetchById,
    addData,
    updateData,
    softDeleteData,
} = require("../../../../shared/helpers/masterCreator")({table:'MST_OPS_Sub_Service'})

/**
 * @swagger
 * components:
 *   schemas:
 *     SubServiceBase:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         name:
 *           type: string
 *         description:
 *           type: string
 *           nullable: true
 *         isActive:
 *           type: boolean
 *         serviceMasterId:
 *           type: string
 *         clientId:
 *           type: integer
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updateAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         createdBy:
 *           type: string
 *         createdById:
 *           type: string
 *         createdByRole:
 *           type: string
 *         updateBy:
 *           type: string
 *           nullable: true
 *       example:
 *         id: "550e8400-e29b-41d4-a716-446655440000"
 *         name: "Express Delivery"
 *         description: "24-hour delivery service"
 *         isActive: true
 *         serviceMasterId: "123e4567-e89b-12d3-a456-426614174000"
 *         clientId: 1000
 *         createdAt: "2024-01-01T00:00:00Z"
 *         updateAt: null
 *         createdBy: "John Doe"
 *         createdById: "user123"
 *         createdByRole: "admin"
 *         updateBy: null
 *
 *     SubServiceCreate:
 *       type: object
 *       required:
 *         - name
 *         - serviceMasterId
 *       properties:
 *         name:
 *           type: string
 *         description:
 *           type: string
 *         serviceMasterId:
 *           type: string
 *       example:
 *         name: "Express Delivery"
 *         description: "24-hour delivery service"
 *         serviceMasterId: "123e4567-e89b-12d3-a456-426614174000"
 *
 *     SubServiceUpdate:
 *       type: object
 *       properties:
 *         name:
 *           type: string
 *         description:
 *           type: string
 *         serviceMasterId:
 *           type: string
 *       example:
 *         name: "Express Delivery Updated"
 *         description: "Updated 24-hour delivery service"
 *         serviceMasterId: "123e4567-e89b-12d3-a456-426614174000"
 *
 * paths:
 *   /subService/search-subService:
 *     post:
 *       summary: Get all sub-services
 *       tags: [SubService]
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
 *                   example:
 *                     name: "Express"
 *                 filters:
 *                   type: object
 *                   example:
 *                     isActive: true
 *                 include:
 *                   type: object
 *                   example:
 *                     serviceMaster: true
 *       responses:
 *         200:
 *           description: List of sub-services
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
 *                       $ref: '#/components/schemas/SubServiceBase'
 *
 *   /subService/details-subService/{id}:
 *     post:
 *       summary: Get sub-service by ID
 *       tags: [SubService]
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
 *       responses:
 *         200:
 *           description: Sub-service details
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/SubServiceBase'
 *
 *   /subService/add-subService:
 *     post:
 *       summary: Create a new sub-service
 *       tags: [SubService]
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
 *               $ref: '#/components/schemas/SubServiceCreate'
 *       responses:
 *         201:
 *           description: Sub-service created successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/SubServiceBase'
 *
 *   /subService/update-subService/{id}:
 *     put:
 *       summary: Update a sub-service
 *       tags: [SubService]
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
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SubServiceUpdate'
 *       responses:
 *         200:
 *           description: Sub-service updated successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/SubServiceBase'
 *
 *   /subService/delete-subService/{id}:
 *     delete:
 *       summary: Soft delete a sub-service
 *       tags: [SubService]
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
 *           description: Sub-service deleted successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/SubServiceBase'
 */

const scopeSubServiceAccess = (req) => {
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

router.post('/search-subService', (req, res, next) => {
    scopeSubServiceAccess(req);
    return requestHandler(fetchAllData)(req, res, next);
});

router.post('/details-subService/:id', (req, res, next) => {
    scopeSubServiceAccess(req);
    return requestHandler(fetchById)(req, res, next);
});

router.post('/add-subService', async (req, res, next) => {
    try {
        if (!isSuperAdminUser(req.user)) {
            throw AppError.forbidden('Only Super Admin can create sub-service.');
        }

        req.body = req.body || {};
        req.body.clientId = 1000;
        req.body.companyId = req.headers['company'] || req.headers['companyid'] || req.body.companyId || null;

        if (!req.body.name) {
            throw AppError.badRequest('Sub-service name is required');
        }

        if (req.body.serviceMasterId) {
            const serviceExists = await prisma.MST_OPS_Service.findUnique({
                where: { id: req.body.serviceMasterId },
            });
            if (!serviceExists) {
                throw AppError.badRequest('Service master not found');
            }
        }

        return requestHandler(addData)(req, res, next);
    } catch (err) {
        next(err);
    }
});

router.put('/update-subService/:id', async (req, res, next) => {
    try {
        if (!isSuperAdminUser(req.user)) {
            throw AppError.forbidden('Only Super Admin can update sub-service.');
        }

        req.body = req.body || {};
        req.body.clientId = 1000;

        const id = req.params.id;
        const existing = await prisma.MST_OPS_Sub_Service.findUnique({
            where: { id },
        });

        if (!existing) {
            throw AppError.notFound('Sub-service not found');
        }

        if (req.body.serviceMasterId) {
            const serviceExists = await prisma.MST_OPS_Service.findUnique({
                where: { id: req.body.serviceMasterId },
            });
            if (!serviceExists) {
                throw AppError.badRequest('Service master not found');
            }
        }

        return requestHandler(updateData)(req, res, next);
    } catch (err) {
        next(err);
    }
});

router.delete('/delete-subService/:id?', (req, res, next) => {
    if (!isSuperAdminUser(req.user)) {
        return next(AppError.forbidden('Only Super Admin can delete sub-service.'));
    }
    return requestHandler(softDeleteData)(req, res, next);
});

module.exports = router;
