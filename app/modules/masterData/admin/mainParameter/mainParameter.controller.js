const router = require('express').Router();
const { requestHandler } = require('../../../../shared/http/reqHandler');
const authService = require('../../../../auth/auth.service');
const commonUtil = require('../../../../shared/helpers/commonUtil');
const prisma = require('../../../../shared/prisma/prisma');
const AppError = require('../../../../shared/errors/AppError');

const {
    fetchAllData,
    fetchById,
    addData,
    updateData,
    deleteData
} = require('../../../../shared/helpers/masterCreator')({ table: 'MST_ADM_MainParameter' });

const normalizePayload = (body) => {
    if (!body || typeof body !== 'object') return;

    Object.keys(body).forEach((key) => {
        if (body[key] === undefined) {
            delete body[key];
        }
    });

    const boolFields = [
        'mandatory',
        'auditTaskApplicable',
        'dataAnalysisApplicable',
        'complianceAmendments',
        'transport',
        'warehouse',
        'accessDataFromApi',
        'standardMandatory',
        'isActive'
    ];

    boolFields.forEach((field) => {
        if (field in body && body[field] !== null && body[field] !== undefined) {
            if (typeof body[field] === 'string') {
                const lower = body[field].trim().toLowerCase();
                body[field] = lower === 'yes' || lower === 'true' || lower === '1';
            } else if (typeof body[field] === 'number') {
                body[field] = body[field] === 1;
            }
        }
    });

    if (body.weightage !== undefined && body.weightage !== null && body.weightage !== '') {
        const num = Number(body.weightage);
        if (!isNaN(num)) {
            body.weightage = num;
        }
    }

    if (body.lastDateAmendment) {
        const d = new Date(body.lastDateAmendment);
        if (!isNaN(d.getTime())) {
            body.lastDateAmendment = d.toISOString();
        }
    }

    if ('responseOptions' in body) {
        if (Array.isArray(body.responseOptions)) {
            body.responseOptions = body.responseOptions
                .map((opt) => (typeof opt === 'string' ? opt.trim() : String(opt || '').trim()))
                .filter((opt) => opt !== '');
        } else if (body.responseOptions === null || body.responseOptions === undefined || body.responseOptions === '') {
            body.responseOptions = [];
        } else if (typeof body.responseOptions === 'string') {
            body.responseOptions = body.responseOptions
                .split(',')
                .map((opt) => opt.trim())
                .filter((opt) => opt !== '');
        } else {
            body.responseOptions = [];
        }
    }
};

const validateServiceReferences = async (body) => {
    if (body.serviceId) {
        const found = await prisma.MST_OPS_Service.findFirst({
            where: { id: body.serviceId, deleted: false },
            select: { id: true },
        });
        if (!found) {
            throw AppError.badRequest(`Invalid serviceId: ${body.serviceId}. Record not found in service master.`);
        }
    }
    if (body.subServiceId) {
        const found = await prisma.MST_OPS_Sub_Service.findFirst({
            where: { id: body.subServiceId, deleted: false },
            select: { id: true },
        });
        if (!found) {
            throw AppError.badRequest(`Invalid subServiceId: ${body.subServiceId}. Record not found in sub service master.`);
        }
    }
};

/**
 * @swagger
 * components:
 *   schemas:
 *     GeneralCodeRef:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         codeType:
 *           type: string
 *           example: "PARAM_TYPE"
 *         codeValue:
 *           type: string
 *           example: "REG_COMPLIANCE"
 *         codeDescription:
 *           type: string
 *           example: "Regulatory Compliance"
 *
 *     MainParameter:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         parameterCode:
 *           type: string
 *           example: "ALLDC02181"
 *         mainParameterId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         mainParameter:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         subParameter:
 *           type: string
 *           example: "BSI (British Standards Institution) standards"
 *         weightage:
 *           type: number
 *           example: 10
 *         parameterTypeId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         parameterType:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         parameterAssessment:
 *           type: string
 *           example: "ISO 45001:2018 (Occupational Health and Safety Management Systems)"
 *         lastDateAmendment:
 *           type: string
 *           format: date-time
 *           example: "2032-03-29T00:00:00.000Z"
 *         hintForParameter:
 *           type: string
 *           example: "ISO 45001:2018 (Occupational Health and Safety Management Systems)"
 *         domainId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         domain:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         country:
 *           type: string
 *           example: "India"
 *         state:
 *           type: string
 *           example: "All"
 *         mandatory:
 *           type: boolean
 *           example: true
 *         apiSourceId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         apiSource:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         apiUrl:
 *           type: string
 *           example: "Http"
 *         responseTypeId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         responseType:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         responseOptions:
 *           type: array
 *           items:
 *             type: string
 *           example: ["Yes", "No"]
 *         serviceId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_OPS_Service
 *         service:
 *           type: object
 *           properties:
 *             id:
 *               type: string
 *               format: uuid
 *             serviceCode:
 *               type: string
 *             nameCode:
 *               type: string
 *             description:
 *               type: string
 *             serviceName:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                 codeValue:
 *                   type: string
 *         subServiceId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_OPS_Sub_Service
 *         subService:
 *           type: object
 *           properties:
 *             id:
 *               type: string
 *               format: uuid
 *             name:
 *               type: string
 *             description:
 *               type: string
 *             serviceMasterId:
 *               type: string
 *         auditTaskApplicable:
 *           type: boolean
 *           example: false
 *         dataAnalysisApplicable:
 *           type: boolean
 *           example: false
 *         complianceAmendments:
 *           type: boolean
 *           example: false
 *         sourceId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         source:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         overallGroupingValueId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         overallGroupingValue:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         transport:
 *           type: boolean
 *           example: true
 *         warehouse:
 *           type: boolean
 *           example: true
 *         accessDataFromApi:
 *           type: boolean
 *           example: false
 *         questions:
 *           type: string
 *           example: "Are you ISO 45001:2018 certified?"
 *         standardMandatory:
 *           type: boolean
 *           example: false
 *         specialCommodityValueId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         specialCommodityValue:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         productCategoryId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_GBL_GeneralCode
 *         productCategory:
 *           $ref: '#/components/schemas/GeneralCodeRef'
 *         clientId:
 *           type: integer
 *           example: 1
 *         companyId:
 *           type: string
 *           format: uuid
 *         isActive:
 *           type: boolean
 *           example: true
 *         createdBy:
 *           type: string
 *           example: "Admin"
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updateBy:
 *           type: string
 *         updateAt:
 *           type: string
 *           format: date-time
 *
 *     MainParameterCreate:
 *       type: object
 *       properties:
 *         parameterCode:
 *           type: string
 *           description: Optional. Auto-generated if omitted.
 *           example: "ALLDC02181"
 *         mainParameterId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         subParameter:
 *           type: string
 *           example: "BSI (British Standards Institution) standards"
 *         weightage:
 *           type: number
 *           example: 10
 *         parameterTypeId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         parameterAssessment:
 *           type: string
 *           example: "ISO 45001:2018 (Occupational Health and Safety Management Systems)"
 *         lastDateAmendment:
 *           type: string
 *           format: date-time
 *           example: "2032-03-29T00:00:00.000Z"
 *         hintForParameter:
 *           type: string
 *           example: "ISO 45001:2018 (Occupational Health and Safety Management Systems)"
 *         domainId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         country:
 *           type: string
 *           example: "India"
 *         state:
 *           type: string
 *           example: "All"
 *         mandatory:
 *           type: boolean
 *           example: true
 *         apiSourceId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         apiUrl:
 *           type: string
 *           example: "Http"
 *         responseTypeId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         responseOptions:
 *           type: array
 *           items:
 *             type: string
 *           example: ["Yes", "No"]
 *         serviceId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_OPS_Service
 *         subServiceId:
 *           type: string
 *           format: uuid
 *           description: Reference to MST_OPS_Sub_Service
 *         auditTaskApplicable:
 *           type: boolean
 *           example: false
 *         dataAnalysisApplicable:
 *           type: boolean
 *           example: false
 *         complianceAmendments:
 *           type: boolean
 *           example: false
 *         sourceId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         overallGroupingValueId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         transport:
 *           type: boolean
 *           example: true
 *         warehouse:
 *           type: boolean
 *           example: true
 *         accessDataFromApi:
 *           type: boolean
 *           example: false
 *         questions:
 *           type: string
 *           example: "Are you ISO 45001:2018 certified?"
 *         standardMandatory:
 *           type: boolean
 *           example: false
 *         specialCommodityValueId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         productCategoryId:
 *           type: string
 *           format: uuid
 *           description: Quick Code reference to MST_GBL_GeneralCode
 *         isActive:
 *           type: boolean
 *           example: true
 *
 *     MainParameterUpdate:
 *       type: object
 *       properties:
 *         mainParameterId:
 *           type: string
 *           format: uuid
 *         subParameter:
 *           type: string
 *         weightage:
 *           type: number
 *         parameterTypeId:
 *           type: string
 *           format: uuid
 *         parameterAssessment:
 *           type: string
 *         lastDateAmendment:
 *           type: string
 *           format: date-time
 *         hintForParameter:
 *           type: string
 *         domainId:
 *           type: string
 *           format: uuid
 *         country:
 *           type: string
 *         state:
 *           type: string
 *         mandatory:
 *           type: boolean
 *         apiSourceId:
 *           type: string
 *           format: uuid
 *         apiUrl:
 *           type: string
 *         responseTypeId:
 *           type: string
 *           format: uuid
 *         responseOptions:
 *           type: array
 *           items:
 *             type: string
 *           example: ["Yes", "No"]
 *         serviceId:
 *           type: string
 *           format: uuid
 *         subServiceId:
 *           type: string
 *           format: uuid
 *         auditTaskApplicable:
 *           type: boolean
 *         dataAnalysisApplicable:
 *           type: boolean
 *         complianceAmendments:
 *           type: boolean
 *         sourceId:
 *           type: string
 *           format: uuid
 *         overallGroupingValueId:
 *           type: string
 *           format: uuid
 *         transport:
 *           type: boolean
 *         warehouse:
 *           type: boolean
 *         accessDataFromApi:
 *           type: boolean
 *         questions:
 *           type: string
 *         standardMandatory:
 *           type: boolean
 *         specialCommodityValueId:
 *           type: string
 *           format: uuid
 *         productCategoryId:
 *           type: string
 *           format: uuid
 *         isActive:
 *           type: boolean
 */

/**
 * @swagger
 * tags:
 *   - name: Main Parameter Master
 *     description: Main Parameter Master management APIs
 */

/**
 * @swagger
 * paths:
 *   /mainParameter/search-mainParameter:
 *     post:
 *       summary: Search and list main parameters
 *       tags: [Main Parameter Master]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       requestBody:
 *         required: false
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
 *                 filters:
 *                   type: object
 *                   additionalProperties: true
 *                 include:
 *                   type: object
 *                   additionalProperties: true
 *       responses:
 *         200:
 *           description: List of main parameters
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     type: object
 *
 *   /mainParameter/details-mainParameter/{id}:
 *     post:
 *       summary: Get main parameter details by ID
 *       tags: [Main Parameter Master]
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
 *         required: false
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 include:
 *                   type: object
 *                   additionalProperties: true
 *       responses:
 *         200:
 *           description: Main parameter details
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/MainParameter'
 *
 *   /mainParameter/add-mainParameter:
 *     post:
 *       summary: Create a new main parameter
 *       tags: [Main Parameter Master]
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
 *               $ref: '#/components/schemas/MainParameterCreate'
 *       responses:
 *         200:
 *           description: Main parameter created successfully
 *
 *   /mainParameter/update-mainParameter/{id}:
 *     put:
 *       summary: Update an existing main parameter
 *       tags: [Main Parameter Master]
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
 *               $ref: '#/components/schemas/MainParameterUpdate'
 *       responses:
 *         200:
 *           description: Main parameter updated successfully
 *
 *   /mainParameter/delete-mainParameter/{id}:
 *     delete:
 *       summary: Delete main parameter
 *       tags: [Main Parameter Master]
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
 *                 ids:
 *                   type: array
 *                   items:
 *                     type: string
 *       responses:
 *         200:
 *           description: Deleted successfully
 */

const scopeMainParameterAccess = (req) => {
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

const isSuperAdminUser = (user) => {
    const role = String(user?.role || '').trim().toLowerCase();
    const clientId = Number(user?.clientId);
    return role === 'super admin' || role === 'superadmin' || user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;
};

router.all('*', authService.validate);

router.post('/search-mainParameter', (req, res, next) => {
    req.body = req.body || {};

    // When filters are sent (e.g. for assessment selection) and limit/page are not explicitly provided,
    // do not truncate to 150 - fetch all matching parameters
    if (req.body.limit === undefined && req.body.page === undefined) {
        req.body.pagination = false;
    }

    scopeMainParameterAccess(req);
    return requestHandler(fetchAllData)(req, res, next);
});

router.post('/details-mainParameter/:id', (req, res, next) => {
    scopeMainParameterAccess(req);
    return requestHandler(fetchById)(req, res, next);
});

router.post('/add-mainParameter', async (req, res, next) => {
    try {
        if (!isSuperAdminUser(req.user)) {
            throw AppError.forbidden('Only Super Admin can create main parameter.');
        }

        req.body = req.body || {};
        req.body.clientId = 1000;
        req.body.companyId = req.headers['company'] || req.headers['companyid'] || req.body.companyId || null;

        req.body.parameterCode = await commonUtil.autoGenerateCode(
            'MST_ADM_MainParameter',
            'PARAM',
            'parameterCode',
            1000,
            req.body.companyId
        );
        normalizePayload(req.body);
        await validateServiceReferences(req.body);
        return requestHandler(addData)(req, res, next);
    } catch (error) {
        next(error);
    }
});

router.put('/update-mainParameter/:id', async (req, res, next) => {
    try {
        if (!isSuperAdminUser(req.user)) {
            throw AppError.forbidden('Only Super Admin can update main parameter.');
        }

        req.body = req.body || {};
        req.body.clientId = 1000;
        normalizePayload(req.body);
        await validateServiceReferences(req.body);
        return requestHandler(updateData)(req, res, next);
    } catch (error) {
        next(error);
    }
});

router.delete('/delete-mainParameter/:id?', (req, res, next) => {
    if (!isSuperAdminUser(req.user)) {
        return next(AppError.forbidden('Only Super Admin can delete main parameter.'));
    }
    return requestHandler(deleteData)(req, res, next);
});

module.exports = router;
