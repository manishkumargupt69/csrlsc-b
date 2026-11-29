const router = require('express').Router();
const { requestHandler } = require('../../../../shared/http/reqHandler');
const authService = require('../../../../auth/auth.service');
const AppError = require('../../../../shared/errors/AppError');
const shipperService = require('./shipper.service');
const { DEFAULT_INCLUDE } = require('./shipper.repository');

const {
    fetchAllData,
    fetchById,
} = require('../../../../shared/helpers/masterCreator')({ table: 'MST_GBL_Shipper' });

const isSuperAdminUser = (user) => {
    const role = String(user?.role || '').trim().toLowerCase();
    const clientId = Number(user?.clientId);
    return role === 'super admin' || role === 'superadmin' || user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;
};

const ensureSuperAdmin = (req) => {
    if (!isSuperAdminUser(req.user)) {
        throw AppError.forbidden('Only Super Admin can perform this action.');
    }
};

/**
 * @swagger
 * components:
 *   schemas:
 *     ShipperContact:
 *       type: object
 *       required:
 *         - contactName
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         roleId:
 *           type: string
 *           format: uuid
 *           description: Role ID from quick code master (MST_GBL_GeneralCode)
 *           example: "e8f9a0b1-1234-4567-89ab-cdef01234567"
 *         contactName:
 *           type: string
 *           example: "Rahul Sharma"
 *         countryCallingCode:
 *           type: string
 *           example: "+91"
 *         phone:
 *           type: string
 *           example: "9876543210"
 *         email:
 *           type: string
 *           format: email
 *           example: "rahul.sharma@acme.com"
 *
 *     Shipper:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         companyName:
 *           type: string
 *           example: "CSRLSC Logistics Private Limited"
 *         cin:
 *           type: string
 *           example: "L12345MH2020PLC123456"
 *         shipperTypeId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *           example: "c3d9a1f2-1234-4567-89ab-cdef01234567"
 *         address:
 *           type: string
 *           example: "Plot No. 42, Sector 18, Industrial Area"
 *         countryId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_ADM_GEO_Country
 *           example: "d1e2f3a4-1234-4567-89ab-cdef01234567"
 *         stateId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_ADM_GEO_State
 *           example: "e2f3a4b5-1234-4567-89ab-cdef01234567"
 *         cityId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_ADM_GEO_City
 *           example: "f3a4b5c6-1234-4567-89ab-cdef01234567"
 *         postalCodeId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_OPS_GEO_PostalCode_Area
 *           example: "a4b5c6d7-1234-4567-89ab-cdef01234567"
 *         expiryDate:
 *           type: string
 *           format: date-time
 *           example: "2027-12-31T00:00:00.000Z"
 *         domainId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *           example: "b5c6d7e8-1234-4567-89ab-cdef01234567"
 *         isActive:
 *           type: boolean
 *           default: true
 *           example: true
 *         services:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/ShipperService'
 *         contacts:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/ShipperContact'
 *
 *     ShipperService:
 *       type: object
 *       required:
 *         - serviceId
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         serviceId:
 *           type: string
 *           format: uuid
 *           example: "2ce432e7-bc92-4be6-ae4b-48f93759398b"
 *         subServiceId:
 *           type: array
 *           items:
 *             type: string
 *             format: uuid
 *           example:
 *             - "ba98c07f-bb70-4990-a229-fb199e1452af"
 *             - "1856220c-b585-44aa-8f9d-9f88ad3d3c34"
 *
 *     ShipperCreate:
 *       type: object
 *       required:
 *         - companyName
 *       properties:
 *         companyName:
 *           type: string
 *           example: "Transporter Shipper"
 *         cin:
 *           type: string
 *           example: "L12345MH2020PLC329111"
 *         shipperTypeId:
 *           type: string
 *           format: uuid
 *           example: "afaa8955-8c50-485b-b089-4783de6b3db2"
 *         address:
 *           type: string
 *           example: "Sector 18, Ulwe"
 *         countryId:
 *           type: string
 *           format: uuid
 *           example: "767a4f6b-8346-42f2-8aaf-1cb4515f4a6a"
 *         stateId:
 *           type: string
 *           format: uuid
 *           example: "bf9988ed-948e-41d0-a475-79a950f09f5f"
 *         cityId:
 *           type: string
 *           format: uuid
 *           example: "afd6e2ec-4171-4204-97f6-633f5cb00f09"
 *         postalCodeId:
 *           type: string
 *           format: uuid
 *           example: "c647adc9-a9de-467e-829a-687b739fff9a"
 *         expiryDate:
 *           type: string
 *           format: date-time
 *           example: "2027-08-24T18:30:00.000Z"
 *         domainId:
 *           type: string
 *           format: uuid
 *           example: "3d6fc2bd-8f6f-4065-8984-32495d7196e8"
 *         isActive:
 *           type: boolean
 *           default: true
 *           example: true
 *         services:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/ShipperService'
 *         contacts:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/ShipperContact'
 *       example:
 *         companyName: "Transporter Shipper"
 *         cin: "L12345MH2020PLC329111"
 *         shipperTypeId: "afaa8955-8c50-485b-b089-4783de6b3db2"
 *         address: "Sector 18, Ulwe"
 *         countryId: "767a4f6b-8346-42f2-8aaf-1cb4515f4a6a"
 *         stateId: "bf9988ed-948e-41d0-a475-79a950f09f5f"
 *         cityId: "afd6e2ec-4171-4204-97f6-633f5cb00f09"
 *         postalCodeId: "c647adc9-a9de-467e-829a-687b739fff9a"
 *         expiryDate: "2027-08-24T18:30:00.000Z"
 *         domainId: "3d6fc2bd-8f6f-4065-8984-32495d7196e8"
 *         services:
 *           - serviceId: "2ce432e7-bc92-4be6-ae4b-48f93759398b"
 *             subServiceId:
 *               - "ba98c07f-bb70-4990-a229-fb199e1452af"
 *               - "1856220c-b585-44aa-8f9d-9f88ad3d3c34"
 *           - serviceId: "405cac33-dfdd-4fc6-b089-1d80a2de749c"
 *             subServiceId:
 *               - "0fdbe8de-bd58-4649-8710-2856d2748abe"
 *               - "4bc3efcb-f1d0-450c-a724-49921e696fc4"
 *               - "e2de8723-2a8e-46c9-b0ce-e217be7c3d05"
 *         isActive: true
 *         contacts:
 *           - id: "92c73f87-6998-4771-82ec-324484acf74a"
 *             roleId: "22df1704-67cd-469d-9282-28e52690867d"
 *             contactName: "satyam pathak"
 *             countryCallingCode: "+91"
 *             phone: "7303484486"
 *             email: "shipper2@csrlsc.com"
 *
 *     ShipperUpdate:
 *       type: object
 *       properties:
 *         companyName:
 *           type: string
 *         cin:
 *           type: string
 *         shipperTypeId:
 *           type: string
 *           format: uuid
 *         address:
 *           type: string
 *         countryId:
 *           type: string
 *           format: uuid
 *         stateId:
 *           type: string
 *           format: uuid
 *         cityId:
 *           type: string
 *           format: uuid
 *         postalCodeId:
 *           type: string
 *           format: uuid
 *         expiryDate:
 *           type: string
 *           format: date-time
 *         domainId:
 *           type: string
 *           format: uuid
 *         services:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/ShipperService'
 *         isActive:
 *           type: boolean
 *         contacts:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/ShipperContact'
 *
 * tags:
 *   - name: Shipper Master
 *     description: APIs for Shipper management (Global Master - Super Admin restricted for creation/modification)
 *
 * /shipper/search-shipper:
 *   post:
 *     summary: Search and list shippers
 *     tags: [Shipper Master]
 *     security:
 *       - TokenAuth: []
 *         CompanyHeader: []
 *         RoleHeader: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               page:
 *                 type: integer
 *                 example: 1
 *               limit:
 *                 type: integer
 *                 example: 10
 *               sortBy:
 *                 type: string
 *                 example: createdAt
 *               sortOrder:
 *                 type: string
 *                 enum: [asc, desc]
 *                 example: desc
 *               search:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *               filters:
 *                 type: object
 *                 additionalProperties: true
 *               include:
 *                 type: object
 *                 additionalProperties: true
 *     responses:
 *       200:
 *         description: List of shippers
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 data:
 *                   type: object
 *
 * /shipper/details-shipper/{id}:
 *   post:
 *     summary: Get shipper details by ID
 *     tags: [Shipper Master]
 *     security:
 *       - TokenAuth: []
 *         CompanyHeader: []
 *         RoleHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               include:
 *                 type: object
 *                 additionalProperties: true
 *     responses:
 *       200:
 *         description: Shipper details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 data:
 *                   $ref: '#/components/schemas/Shipper'
 *       404:
 *         description: Shipper not found
 *
 * /shipper/add-shipper:
 *   post:
 *     summary: Add new shipper (Super Admin only)
 *     tags: [Shipper Master]
 *     security:
 *       - TokenAuth: []
 *         CompanyHeader: []
 *         RoleHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ShipperCreate'
 *     responses:
 *       200:
 *         description: Shipper created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 message:
 *                   type: string
 *                   example: Shipper created successfully
 *                 data:
 *                   $ref: '#/components/schemas/Shipper'
 *       400:
 *         description: Bad Request / Validation error
 *       403:
 *         description: Forbidden - Only Super Admin can perform this action
 *
 * /shipper/update-shipper/{id}:
 *   put:
 *     summary: Update existing shipper (Super Admin only)
 *     tags: [Shipper Master]
 *     security:
 *       - TokenAuth: []
 *         CompanyHeader: []
 *         RoleHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ShipperUpdate'
 *     responses:
 *       200:
 *         description: Shipper updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 message:
 *                   type: string
 *                   example: Shipper updated successfully
 *                 data:
 *                   $ref: '#/components/schemas/Shipper'
 *       400:
 *         description: Bad Request / Validation error
 *       403:
 *         description: Forbidden - Only Super Admin can perform this action
 *       404:
 *         description: Shipper not found
 *
 * /shipper/delete-shipper/{id}:
 *   delete:
 *     summary: Soft delete shipper (Super Admin only)
 *     tags: [Shipper Master]
 *     security:
 *       - TokenAuth: []
 *         CompanyHeader: []
 *         RoleHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               id:
 *                 type: string
 *               ids:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Shipper deleted successfully
 *       403:
 *         description: Forbidden - Only Super Admin can perform this action
 *       404:
 *         description: Shipper not found
 */

router.all('*', authService.validate);

const scopeShipperAccess = (req) => {
    req.body = req.body || {};
    const role = String(req.user?.role || '').trim().toLowerCase();
    const clientId = Number(req.user?.clientId);
    const isSuperAdminOr1001 = role === 'super admin' || role === 'superadmin' || req.user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;

    if (!isSuperAdminOr1001) {
        req.body.clientId = [req.user.clientId, 1000];
        req.body.companyId = [req.headers['company'] || req.headers['companyid'] || '', ''];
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

router.post('/search-shipper', (req, res, next) => {
    scopeShipperAccess(req);

    if (!req.body.sortBy) {
        req.body.sortBy = 'createdAt';
        req.body.sortOrder = req.body.sortOrder || 'desc';
    }

    if (!req.body.include && !req.body.select) {
        if (req.body.services || req.body.contacts || req.body.shipperType || req.body.domain) {
            const { page, limit, sortBy, sortOrder, search, filters, clientId, companyId, ...rest } = req.body;
            req.body.include = rest;
        } else {
            req.body.include = DEFAULT_INCLUDE;
        }
    }

    return requestHandler(fetchAllData)(req, res, next);
});

router.post('/details-shipper/:id', (req, res, next) => {
    scopeShipperAccess(req);

    if (!req.body.include && !req.body.select) {
        if (req.body.services || req.body.contacts || req.body.shipperType || req.body.domain) {
            const { clientId, companyId, ...rest } = req.body;
            req.body.include = rest;
        } else {
            req.body.include = DEFAULT_INCLUDE;
        }
    }

    return requestHandler(fetchById)(req, res, next);
});

router.post('/add-shipper', requestHandler(async (req) => {
    ensureSuperAdmin(req);
    req.body.companyId = req.headers['company'] || req.headers['companyid'] || req.body.companyId || null;
    req.body.clientId = 1000;
    return shipperService.addShipper(req.body, req.user, req.prisma);
}));

router.put('/update-shipper/:id', requestHandler(async (req) => {
    ensureSuperAdmin(req);
    const { id } = req.params;
    req.body.companyId = req.headers['company'] || req.headers['companyid'] || req.body.companyId || null;
    req.body.clientId = 1000;
    return shipperService.updateShipper(id, req.body, req.user, req.prisma);
}));

router.delete(['/delete-shipper/:id?', '/delete-shipper'], requestHandler(async (req) => {
    ensureSuperAdmin(req);
    let ids = [];
    if (Array.isArray(req.body?.ids)) {
        ids = req.body.ids.map(id => typeof id === 'string' ? id.trim() : id).filter(Boolean);
    } else if (Array.isArray(req.body)) {
        ids = req.body.map(id => typeof id === 'string' ? id.trim() : id).filter(Boolean);
    } else if (req.body?.id) {
        ids = [String(req.body.id).trim()];
    } else if (req.body?.shipperId) {
        ids = [String(req.body.shipperId).trim()];
    } else if (req.params?.id) {
        ids = [String(req.params.id).trim()];
    } else if (req.params?.shipperId) {
        ids = [String(req.params.shipperId).trim()];
    } else if (Array.isArray(req.query?.ids)) {
        ids = req.query.ids.map(id => typeof id === 'string' ? id.trim() : id).filter(Boolean);
    } else if (req.query?.id) {
        ids = [String(req.query.id).trim()];
    } else if (req.query?.shipperId) {
        ids = [String(req.query.shipperId).trim()];
    }

    if (ids.length === 0) {
        throw AppError.badRequest('Shipper id is required');
    }

    return shipperService.deleteShipper(ids, req.user, req.prisma);
}));

module.exports = router;
