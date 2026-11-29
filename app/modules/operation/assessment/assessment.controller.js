'use strict';

const path = require('path');
const router = require('express').Router();
const { requestHandler } = require('../../../shared/http/reqHandler');
const authService = require('../../../auth/auth.service');
const { uploadDocument } = require('../../../shared/files/multerUploader');
const assessmentService = require('./assessment.service');
const assessmentRepository = require('./assessment.repository');
const assessmentReportService = require('./assessmentReport.service');
const {
    parseAssessmentPayload,
    validateCreateAssessment,
    validateAssignAuditor,
    validateAuditParameters,
} = require('./assessment.validator');

const {
    fetchAllData,
    fetchById,
} = require('../../../shared/helpers/masterCreator')({ table: 'ASM_Assessment_Header' });

/**
 * @swagger
 * tags:
 *   name: Assessment
 *   description: Assessment Request and Parameter Audit Management
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     AssessmentParameter:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         assessmentId:
 *           type: string
 *           format: uuid
 *         parameterId:
 *           type: string
 *           format: uuid
 *         parameterCode:
 *           type: string
 *           example: "ALLDC00009"
 *         mainParameterId:
 *           type: string
 *           format: uuid
 *         subParameter:
 *           type: string
 *           example: "BSI (British Standards Institution) standards"
 *         weightage:
 *           type: number
 *           example: 0
 *         parameterTypeId:
 *           type: string
 *           format: uuid
 *         parameterAssessment:
 *           type: string
 *           example: "ISO 39001 for road traffic safety"
 *         lastDateAmendment:
 *           type: string
 *           format: date-time
 *         hintForParameter:
 *           type: string
 *         domainId:
 *           type: string
 *           format: uuid
 *         mandatory:
 *           type: boolean
 *           example: true
 *         status:
 *           type: string
 *           example: "Pending"
 *         rating:
 *           type: number
 *           example: 4.5
 *         remarks:
 *           type: string
 *           example: "Meets compliance criteria"
 *         documents:
 *           type: array
 *           items:
 *             type: string
 *           example: ["https://example.com/uploads/documents/evidence_1234.pdf"]
 *
 *     Assessment:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         assessmentNo:
 *           type: string
 *           example: "ASM20261000001"
 *         materialGroupId:
 *           type: string
 *           format: uuid
 *           description: Material Group Quick Code ID (MST_GBL_GeneralCode)
 *         materialGroup:
 *           type: object
 *           description: Material Group Quick Code Object
 *         materialId:
 *           type: string
 *           format: uuid
 *           description: Material Master ID (MST_OPS_Material)
 *         material:
 *           type: object
 *           description: Material Master Object
 *         geoName:
 *           type: string
 *           example: "North Region Zone A"
 *           description: Geographic Name
 *         serviceId:
 *           type: string
 *           format: uuid
 *           description: Service Master ID
 *         subServiceId:
 *           type: string
 *           format: uuid
 *           description: Sub Service Master ID
 *         toBeCompletedBy:
 *           type: string
 *           format: date-time
 *         demandedById:
 *           type: string
 *           format: uuid
 *           description: Shipper Master ID
 *         assesmentOfId:
 *           type: string
 *           format: uuid
 *           description: Shipper Master ID
 *         domainId:
 *           type: string
 *           format: uuid
 *           description: General Code Domain ID
 *         geoTypeId:
 *           type: string
 *           format: uuid
 *           description: Quick Code Geo Type ID (MST_GBL_GeneralCode)
 *         geoType:
 *           type: object
 *           description: Quick Code Geo Type Object
 *         locationId:
 *           type: string
 *           format: uuid
 *           description: Branch ID
 *         auditorId:
 *           type: string
 *           format: uuid
 *           description: Assigned Auditor User ID
 *         status:
 *           type: string
 *           example: "Pending"
 *         parameters:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/AssessmentParameter'
 *
 *     AssessmentCreate:
 *       type: object
 *       required:
 *         - serviceId
 *         - demandedBy
 *         - assesmentOf
 *         - domains
 *         - parameter
 *       properties:
 *         materialGroupId:
 *           type: string
 *           format: uuid
 *           example: "e3d683c8-6d23-4ad3-bcad-9cbf72306d3c"
 *           description: Material Group Quick Code ID (MST_GBL_GeneralCode)
 *         materialId:
 *           type: string
 *           format: uuid
 *           example: "2e87c08d-ae12-475f-bfa5-c0c614b6e5c5"
 *           description: Material Master ID (MST_OPS_Material)
 *         geoName:
 *           type: string
 *           example: "North Region Zone A"
 *           description: Geographic Name
 *         serviceId:
 *           type: string
 *           format: uuid
 *           example: "a7ec3791-43d1-47df-a3cd-d945e5afd40b"
 *         subServiceId:
 *           type: string
 *           format: uuid
 *           example: "2e87c08d-ae12-475f-bfa5-c0c614b6e5c5"
 *         toBeCompletedBy:
 *           type: string
 *           format: date-time
 *           example: "2026-10-28T18:30:00.000Z"
 *         demandedBy:
 *           type: string
 *           format: uuid
 *           example: "f8c81d3f-162e-4192-8470-55652478d92c"
 *         assesmentOf:
 *           type: string
 *           format: uuid
 *           example: "4db8cc89-6100-4962-8446-a3e6f2c86805"
 *         domains:
 *           type: string
 *           format: uuid
 *           example: "e3d683c8-6d23-4ad3-bcad-9cbf72306d3c"
 *         geoType:
 *           type: string
 *           format: uuid
 *           example: "b3f07a3c-1b7f-4318-ae96-33d3e69f88d2"
 *           description: Quick Code Geo Type ID (MST_GBL_GeneralCode)
 *         locationId:
 *           type: string
 *           format: uuid
 *           example: "14a7a503-5846-47fe-8aa8-9d23454a58ce"
 *         parameter:
 *           type: array
 *           items:
 *             type: object
 *       example:
 *         materialGroupId: "e3d683c8-6d23-4ad3-bcad-9cbf72306d3c"
 *         materialId: "2e87c08d-ae12-475f-bfa5-c0c614b6e5c5"
 *         geoName: "North Region Zone A"
 *         serviceId: "a7ec3791-43d1-47df-a3cd-d945e5afd40b"
 *         subServiceId: "2e87c08d-ae12-475f-bfa5-c0c614b6e5c5"
 *         toBeCompletedBy: "2026-10-28T18:30:00.000Z"
 *         demandedBy: "f8c81d3f-162e-4192-8470-55652478d92c"
 *         assesmentOf: "4db8cc89-6100-4962-8446-a3e6f2c86805"
 *         domains: "e3d683c8-6d23-4ad3-bcad-9cbf72306d3c"
 *         geoType: "b3f07a3c-1b7f-4318-ae96-33d3e69f88d2"
 *         locationId: "14a7a503-5846-47fe-8aa8-9d23454a58ce"
 *         parameter:
 *           - id: "da659362-15c4-4e8d-b1f4-bcb53d3d9df1"
 *             parameterCode: "ALLDC00009"
 *             mainParameterId: "7f4f4f18-ea25-4d9f-a474-b5fef15462f4"
 *             subParameter: "BSI (British Standards Institution) standards"
 *             weightage: 0
 *             parameterTypeId: "7dfdb284-db18-4586-bf4a-1e89678ba3f3"
 *             parameterAssessment: "ISO 39001 for road traffic safety"
 *             lastDateAmendment: "2026-04-20 00:00:00"
 *             hintForParameter: "ISO 39001 for road traffic safety"
 *             domainId: "e3d683c8-6d23-4ad3-bcad-9cbf72306d3c"
 *             countryId: null
 *             stateId: null
 *             mandatory: true
 *             apiSourceId: "2c1a2ffc-fe9f-429d-bda0-aae4f8b01daa"
 *             apiUrl: "Http"
 *             responseTypeId: "e98195fd-a791-4e26-927b-b7e5a535c6d5"
 *             responseOptions: []
 *             serviceId: "a7ec3791-43d1-47df-a3cd-d945e5afd40b"
 *             subServiceId: "2e87c08d-ae12-475f-bfa5-c0c614b6e5c5"
 *             auditTaskApplicable: false
 *             dataAnalysisApplicable: false
 *             complianceAmendments: false
 *             sourceId: "99c301f7-55ef-4496-9f79-e888bf1d6c2d"
 *             overallGroupingValueId: null
 *             transport: true
 *             warehouse: true
 *             accessDataFromApi: false
 *             questions: "Please confirm your company registration type."
 *             standardMandatory: false
 *             specialCommodityValueId: "e4704684-7c08-4e3b-bc44-cb929d3600ce"
 *             productCategoryId: "8dc80884-6fe5-416a-a079-7e2f6222494e"
 *             companyId: null
 *             clientId: 1000
 *           - id: "ec365403-40fa-41b0-b460-6016a33f9719"
 *             parameterCode: "ALLDC00012"
 *             mainParameterId: "79b58969-1fe5-414f-bc55-44a56585a1da"
 *             subParameter: "Motor Vehicles Act, 1988 & Central Motor Vehicles Rules (CMVR), 1989"
 *             weightage: 0
 *             parameterTypeId: "7825cb9f-3b6e-4d6c-af2c-a15c4d3c6437"
 *             parameterAssessment: "Section 66 :Do you have all the route permits you operate in?"
 *             lastDateAmendment: "2026-04-23 00:00:00"
 *             hintForParameter: "Section 66 :Do you have all the route permits you operate in?"
 *             domainId: "e3d683c8-6d23-4ad3-bcad-9cbf72306d3c"
 *             countryId: null
 *             stateId: null
 *             mandatory: true
 *             apiSourceId: "2c1a2ffc-fe9f-429d-bda0-aae4f8b01daa"
 *             apiUrl: "Http"
 *             responseTypeId: "e98195fd-a791-4e26-927b-b7e5a535c6d5"
 *             responseOptions: []
 *             serviceId: "a7ec3791-43d1-47df-a3cd-d945e5afd40b"
 *             subServiceId: "2e87c08d-ae12-475f-bfa5-c0c614b6e5c5"
 *             auditTaskApplicable: false
 *             dataAnalysisApplicable: false
 *             complianceAmendments: false
 *             sourceId: "99c301f7-55ef-4496-9f79-e888bf1d6c2d"
 *             overallGroupingValueId: null
 *             transport: true
 *             warehouse: true
 *             accessDataFromApi: false
 *             questions: "Please confirm your company registration type."
 *             standardMandatory: false
 *             specialCommodityValueId: "e4704684-7c08-4e3b-bc44-cb929d3600ce"
 *             productCategoryId: "8dc80884-6fe5-416a-a079-7e2f6222494e"
 *             companyId: null
 *             clientId: 1000
 *
 *     AssessmentAssignAuditor:
 *       type: object
 *       required:
 *         - auditorIds
 *       properties:
 *         auditorIds:
 *           type: array
 *           items:
 *             type: string
 *             format: uuid
 *           example: ["f65a8f15-9162-4e3a-8d6d-3339f737ba00"]
 *           description: Array of Auditor User IDs
 *         remarks:
 *           type: string
 *           example: "Assigned auditors for physical inspection"
 *           description: Remarks or instructions for the audit assignment
 *
 *     AssessmentAuditItem:
 *       type: object
 *       required:
 *         - id
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *           example: "8068a416-3c16-42b3-bb2e-d3cf17037b0a"
 *         rating:
 *           type: number
 *           nullable: true
 *           example: 5
 *         answer:
 *           type: string
 *           nullable: true
 *           example: "abc, kjhg"
 *         documents:
 *           type: array
 *           items:
 *             type: string
 *           example: ["evidence_1234.pdf"]
 *         remarks:
 *           type: string
 *           nullable: true
 *           example: "Satisfactory compliance"
 *         status:
 *           type: string
 *           example: "Audited"
 *
 * /assessment/search-assessment:
 *   post:
 *     summary: Search assessment records (using masterCreator)
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fromDate:
 *                 type: string
 *                 format: date
 *                 example: "2026-01-01"
 *                 description: Filter assessments from date (YYYY-MM-DD)
 *               toDate:
 *                 type: string
 *                 format: date
 *                 example: "2026-12-31"
 *                 description: Filter assessments to date (YYYY-MM-DD)
 *               page:
 *                 type: integer
 *                 example: 1
 *               limit:
 *                 type: integer
 *                 example: 50
 *               sortBy:
 *                 type: string
 *                 example: "createdAt"
 *               sortOrder:
 *                 type: string
 *                 enum: [asc, desc]
 *                 example: "desc"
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
 *         description: Search results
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
 * /assessment/details-assessment/{id}:
 *   post:
 *     summary: Get assessment details by ID (using masterCreator)
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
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
 *         description: Assessment details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 data:
 *                   $ref: '#/components/schemas/Assessment'
 *
 * /assessment/add-assessment:
 *   post:
 *     summary: Create a new assessment request with parameters
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AssessmentCreate'
 *     responses:
 *       201:
 *         description: Assessment created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 data:
 *                   $ref: '#/components/schemas/Assessment'
 *
 * /assessment/assign-auditor/{id}:
 *   put:
 *     summary: Assign auditor(s) to an assessment request with remarks
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         description: Assessment ID
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AssessmentAssignAuditor'
 *     responses:
 *       200:
 *         description: Auditor assigned successfully
 *
 * /assessment/audit-parameters/{id}:
 *   put:
 *     summary: Rate assessment parameters and attach documents
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         description: Assessment ID
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: array
 *             items:
 *               $ref: '#/components/schemas/AssessmentAuditItem'
 *     responses:
 *       200:
 *         description: Parameters audited successfully
 *
 * /assessment/update-assessment/{id}:
 *   put:
 *     summary: Update assessment header
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               materialGroupId:
 *                 type: string
 *                 format: uuid
 *                 description: Quick Code Material Group ID (MST_GBL_GeneralCode)
 *               materialId:
 *                 type: string
 *                 format: uuid
 *                 description: Material Master ID (MST_OPS_Material)
 *               geoName:
 *                 type: string
 *                 description: Geographic Name
 *               toBeCompletedBy:
 *                 type: string
 *                 format: date-time
 *               geoType:
 *                 type: string
 *                 format: uuid
 *                 description: Quick Code Geo Type ID (MST_GBL_GeneralCode)
 *               remarks:
 *                 type: string
 *               status:
 *                 type: string
 *     responses:
 *       200:
 *         description: Assessment updated successfully
 *
 * /assessment/delete-assessment/{id}:
 *   delete:
 *     summary: Soft delete assessment request(s) by ID in path or array of IDs in request body
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: false
 *         schema:
 *           type: string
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
 *             example:
 *               ids: ["uuid-1", "uuid-2"]
 *     responses:
 *       200:
 *         description: Assessment deleted successfully
 */

const DEFAULT_ASSESSMENT_INCLUDE = {
    service: {
        select: {
            id: true,
            nameCode: true,
            serviceCode: true,
        },
    },
    subService: {
        select: {
            id: true,
            name: true,
            description: true,
        },
    },
    demandedBy: {
        select: {
            id: true,
            companyName: true,
            cin: true,
            address: true,
        },
    },
    assesmentOf: {
        select: {
            id: true,
            companyName: true,
            cin: true,
            address: true,
        },
    },
    domain: {
        select: {
            id: true,
            codeValue: true,
            codeType: true,
            description: true,
        },
    },
    location: {
        select: {
            id: true,
            nameCode: true,
            branchName: true,
            branchCode: true,
        },
    },
    auditor: {
        select: {
            id: true,
            name: true,
            email: true,
            mobile: true,
            role: true,
        },
    },
    parameters: {
        where: { deleted: false },
        orderBy: { createdAt: 'asc' },
        include: {
            mainParameter: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            parameterType: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            domain: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            apiSource: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            country: {
                select: {
                    id: true,
                    name: true,
                    nameCode: true,
                },
            },
            state: {
                select: {
                    id: true,
                    name: true,
                    nameCode: true,
                },
            },
            responseType: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            service: {
                select: {
                    id: true,
                    nameCode: true,
                    serviceCode: true,
                },
            },
            subService: {
                select: {
                    id: true,
                    name: true,
                    description: true,
                },
            },
            source: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            overallGroupingValue: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            specialCommodityValue: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
            productCategory: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
        },
    },
};

router.all('*', authService.validate);

router.post('/search-assessment', requestHandler(async (req, res, next) => {
    req.body = { ...(req.body || {}) };

    const role = String(req.user?.role || '').trim().toLowerCase();
    const isSuperAdmin = role === 'super admin' || role === 'superadmin' || req.user?.isSuperAdmin === true;
    const isClient1000Or1001 = req.user?.clientId === 1000 || req.user?.clientId === 1001;
    const isAdmin = isSuperAdmin || isClient1000Or1001 || role.includes('admin') || req.user?.isAdmin === true;

    if (isSuperAdmin || isClient1000Or1001) {
        // Super Admin (1000) and Client 1001 can see requests of ALL clients
        if (req.body.filters?.clientId !== undefined) {
            req.body.clientId = req.body.filters.clientId;
        } else if (req.body.clientId !== undefined) {
            req.body.clientId = req.body.clientId;
        } else {
            delete req.body.clientId;
        }

        // Do not force companyId header for admin (1000/1001); allow viewing across all clients & companies
        if (req.body.filters?.companyId !== undefined) {
            req.body.companyId = req.body.filters.companyId;
        } else if (req.body.companyId !== undefined) {
            req.body.companyId = req.body.companyId;
        } else {
            delete req.body.companyId;
        }
    } else {
        // Other clients can ONLY see their own client's requests
        req.body.clientId = req.user.clientId;
        if (req.body.filters) {
            req.body.filters.clientId = req.user.clientId;
        }
        if (req.headers['company']) {
            req.body.companyId = req.headers['company'];
        }
    }

    if (!isAdmin && req.user?.id) {
        req.body._rawWhere = {
            ...(req.body._rawWhere || {}),
            AND: [
                ...((req.body._rawWhere && Array.isArray(req.body._rawWhere.AND)) ? req.body._rawWhere.AND : []),
                {
                    OR: [
                        { createdById: req.user.id },
                        { auditorId: req.user.id },
                        { auditors: { some: { auditorId: req.user.id } } },
                    ],
                },
            ],
        };
    }

    // Intercept date range filters (fromDate / toDate)
    const fromDate = req.body.fromDate || req.body.filters?.fromDate;
    const toDate = req.body.toDate || req.body.filters?.toDate;
    if (fromDate || toDate) {
        const dateCondition = {};
        if (fromDate) {
            const start = new Date(fromDate);
            start.setHours(0, 0, 0, 0);
            dateCondition.gte = start;
        }
        if (toDate) {
            const end = new Date(toDate);
            end.setHours(23, 59, 59, 999);
            dateCondition.lte = end;
        }
        req.body._rawWhere = {
            ...(req.body._rawWhere || {}),
            AND: [
                ...((req.body._rawWhere && Array.isArray(req.body._rawWhere.AND)) ? req.body._rawWhere.AND : []),
                {
                    OR: [
                        { toBeCompletedBy: dateCondition },
                        { createdAt: dateCondition },
                    ],
                },
            ],
        };
        delete req.body.fromDate;
        delete req.body.toDate;
        if (req.body.filters) {
            delete req.body.filters.fromDate;
            delete req.body.filters.toDate;
        }
    }

    // Intercept custom filters not in baseline Prisma client
    const customFilters = {};
    if (req.body.materialGroupId) customFilters.materialGroupId = req.body.materialGroupId;
    if (req.body.materialId) customFilters.materialId = req.body.materialId;
    if (req.body.geoTypeId || req.body.geoType) customFilters.geoTypeId = req.body.geoTypeId || req.body.geoType;
    if (req.body.geoName) customFilters.geoName = req.body.geoName;

    delete req.body.materialGroupId;
    delete req.body.materialId;
    delete req.body.geoType;
    delete req.body.geoTypeId;
    delete req.body.geoName;
    delete req.body.productId;

    if (req.body.filters) {
        if (req.body.filters.materialGroupId) {
            customFilters.materialGroupId = req.body.filters.materialGroupId;
            delete req.body.filters.materialGroupId;
        }
        if (req.body.filters.materialId) {
            customFilters.materialId = req.body.filters.materialId;
            delete req.body.filters.materialId;
        }
        if (req.body.filters.geoTypeId || req.body.filters.geoType) {
            customFilters.geoTypeId = req.body.filters.geoTypeId || req.body.filters.geoType;
            delete req.body.filters.geoTypeId;
            delete req.body.filters.geoType;
        }
        if (req.body.filters.geoName) {
            customFilters.geoName = req.body.filters.geoName;
            delete req.body.filters.geoName;
        }
        delete req.body.filters.productId;
    }

    if (Object.keys(customFilters).length > 0) {
        const conditions = ['deleted = false'];
        const params = [];
        let idx = 1;
        if (customFilters.materialGroupId) {
            conditions.push(`"materialGroupId" = $${idx++}`);
            params.push(customFilters.materialGroupId);
        }
        if (customFilters.materialId) {
            conditions.push(`"materialId" = $${idx++}`);
            params.push(customFilters.materialId);
        }
        if (customFilters.geoTypeId) {
            conditions.push(`"geoTypeId" = $${idx++}`);
            params.push(customFilters.geoTypeId);
        }
        if (customFilters.geoName) {
            conditions.push(`"geoName" ILIKE $${idx++}`);
            params.push(`%${customFilters.geoName}%`);
        }
        const matchingRows = await prisma.$queryRawUnsafe(
            `SELECT id FROM "ASM_Assessment_Header" WHERE ${conditions.join(' AND ')}`,
            ...params
        );
        const matchingIds = matchingRows.map(r => r.id);
        req.body._rawWhere = {
            ...(req.body._rawWhere || {}),
            id: { in: matchingIds },
        };
    }

    if (!req.body.include && !req.body.select) {
        req.body.include = DEFAULT_ASSESSMENT_INCLUDE;
    }

    const result = await fetchAllData(req, res, next);
    const baseUrl = getBaseUrl(req);

    const resolveParamDocs = (assessment) => {
        if (!assessment) return assessment;
        if (Array.isArray(assessment.parameters)) {
            assessment.parameters = assessment.parameters.map((p) => {
                const docRes = assessmentRepository.resolveDocumentUrls(p.document, baseUrl);
                const { documentUrl, documentPath, documentUrls, document, ...restParam } = p;
                return {
                    ...restParam,
                    answer: p.answer !== undefined ? p.answer : (p.remarks || null),
                    documents: docRes.list,
                };
            });
        }
        return assessment;
    };

    if (result && Array.isArray(result.data)) {
        result.data = result.data.map(resolveParamDocs);
        await assessmentRepository.enrichWithGeoType(result.data);
    } else if (result?.data?.data && Array.isArray(result.data.data)) {
        result.data.data = result.data.data.map(resolveParamDocs);
        await assessmentRepository.enrichWithGeoType(result.data.data);
    }

    return result;
}));

const getBaseUrl = (req) => {
    if (!req) return 'http://34.100.253.156/csrlsc-api';
    const forwardedProto = req.headers?.['x-forwarded-proto'];
    const protocol = forwardedProto || req.protocol || 'http';
    const host = req.headers?.['x-forwarded-host'] || (req.get ? req.get('host') : (req.headers?.host || ''));

    const env = process.env.NODE_ENV;
    if (env === 'local' || host.includes('localhost') || host.includes('127.0.0.1')) {
        return `http://localhost:${process.env.PORT || 5014}`;
    }

    const forwardedPrefix = req.headers?.['x-forwarded-prefix'];
    const configuredBasePath = process.env.SWAGGER_BASE_PATH;
    const basePath = forwardedPrefix || configuredBasePath || '/csrlsc-api';
    const cleanBasePath = basePath.startsWith('/') ? basePath : `/${basePath}`;

    if (host) {
        return `${protocol}://${host}${cleanBasePath}`;
    }
    if (env === 'development') return `http://dev.loginetra.com${cleanBasePath}`;
    if (env === 'staging') return `http://staging.loginetra.com${cleanBasePath}`;
    return `http://34.100.253.156${cleanBasePath}`;
};

const getAssessmentDetailsHandler = async (req) => {
    const id = req.params?.id || req.body?.id || req.query?.id;
    if (!id) throw AppError.badRequest('Assessment ID is required');

    const baseUrl = getBaseUrl(req);
    const assessment = await assessmentService.getAssessmentById(id, baseUrl, req.user);

    return {
        message: 'Data Get Successfully',
        data: {
            data: assessment,
        },
    };
};

router.post(['/details-assessment/:id', '/details-assessment'], requestHandler(getAssessmentDetailsHandler));
router.get(['/details-assessment/:id', '/details-assessment'], requestHandler(getAssessmentDetailsHandler));

router.post('/add-assessment', requestHandler(async (req) => {
    const payload = parseAssessmentPayload(req.body);
    validateCreateAssessment(payload);

    const user = {
        id: req.user?.id,
        name: req.user?.name,
        role: req.user?.role,
        clientId: req.user?.clientId,
        companyId: req.headers['company'],
    };

    return await assessmentService.createAssessment(payload, user);
}));

router.put('/assign-auditor/:id', requestHandler(async (req) => {
    const payload = parseAssessmentPayload(req.body);
    validateAssignAuditor(payload);

    const user = {
        id: req.user?.id,
        name: req.user?.name,
        role: req.user?.role,
        clientId: req.user?.clientId,
        companyId: req.headers['company'],
    };

    return await assessmentService.assignAuditor(req.params.id, payload, user);
}));

const parseFilesMeta = (rawMeta) => {
    if (!rawMeta) return [];
    const list = Array.isArray(rawMeta) ? rawMeta : [rawMeta];
    const result = [];
    for (const item of list) {
        if (typeof item === 'string') {
            try {
                const parsed = JSON.parse(item);
                if (Array.isArray(parsed)) {
                    result.push(...parsed);
                } else if (parsed && typeof parsed === 'object') {
                    result.push(parsed);
                }
            } catch (_) {}
        } else if (item && typeof item === 'object') {
            result.push(item);
        }
    }
    return result;
};

const mapUploadedFilesToParameters = (items, files = [], rawFilesMeta = null) => {
    if (!Array.isArray(items) || items.length === 0) return items;

    const filesMetaList = parseFilesMeta(rawFilesMeta);
    const paramFilesMap = new Map();

    if (Array.isArray(files) && files.length > 0) {
        files.forEach((file, index) => {
            const filePath = file.path.replace(/\\/g, '/');
            let matchedMeta = null;

            if (filesMetaList.length > 0) {
                matchedMeta = filesMetaList.find((m) => m.name === file.originalname);
                if (!matchedMeta && file.originalname) {
                    matchedMeta = filesMetaList.find(
                        (m) => (m.uniqueId && file.originalname.includes(m.uniqueId)) || (m.id && file.originalname.includes(m.id))
                    );
                }
                if (!matchedMeta && filesMetaList[index]) {
                    matchedMeta = filesMetaList[index];
                }
            }

            const targetParamId = matchedMeta?.parameterId || items[index]?.id || items[0]?.id;
            if (targetParamId) {
                if (!paramFilesMap.has(targetParamId)) {
                    paramFilesMap.set(targetParamId, []);
                }
                paramFilesMap.get(targetParamId).push(filePath);
            }
        });
    }

    const normalizeDoc = (val) => {
        if (!val || typeof val !== 'string') return null;
        let clean = decodeURIComponent(val.trim()).replace(/\\/g, '/');
        const match = clean.match(/(?:^https?:\/\/[^\/]+(?:\/[^\/]+)*\/|\/?)(uploads\/.+)$/i);
        let normalized = match ? match[1] : (
            clean.startsWith('documents/') ? `uploads/${clean}` : (
                clean.startsWith('uploads/') ? clean : (
                    /^https?:\/\//i.test(clean) ? clean : `uploads/documents/${clean.replace(/^\/+/, '')}`
                )
            )
        );
        if (/^https?:\/\//i.test(normalized)) return normalized;
        const parts = normalized.split('/');
        return parts.map(p => encodeURIComponent(p)).join('/');
    };

    items.forEach((item) => {
        const uploadedPaths = (paramFilesMap.get(item.id) || []).map(normalizeDoc).filter(Boolean);
        const allDocs = [];

        if (uploadedPaths.length > 0) {
            allDocs.push(...uploadedPaths);
        } else {
            const existingDocs = item.documents !== undefined ? item.documents : item.document;
            if (existingDocs) {
                let docList = [];
                if (Array.isArray(existingDocs)) {
                    docList = existingDocs;
                } else if (typeof existingDocs === 'string') {
                    const trimmed = existingDocs.trim();
                    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
                        try {
                            const parsed = JSON.parse(trimmed);
                            if (Array.isArray(parsed)) docList = parsed;
                            else docList = [trimmed];
                        } catch (_) {
                            const inner = trimmed.slice(1, -1).trim();
                            if (inner) {
                                docList = inner.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
                            } else {
                                docList = [];
                            }
                        }
                    } else {
                        docList = [trimmed];
                    }
                }
                const normalizedExisting = docList.map(normalizeDoc).filter(Boolean);
                allDocs.push(...normalizedExisting);
            }
        }

        const dedupedDocs = Array.from(new Set(allDocs));
        if (dedupedDocs.length === 0) {
            item.document = null;
            item.documents = [];
        } else if (dedupedDocs.length === 1) {
            item.document = dedupedDocs[0];
            item.documents = dedupedDocs;
        } else {
            item.document = JSON.stringify(dedupedDocs);
            item.documents = dedupedDocs;
        }
    });

    return items;
};

router.put('/audit-parameters/:id', uploadDocument.any(), requestHandler(async (req) => {
    const payload = parseAssessmentPayload(req.body);
    validateAuditParameters(payload);

    let items = Array.isArray(payload) ? payload : (payload.parameters || []);
    items = mapUploadedFilesToParameters(items, req.files, req.body.filesMeta);

    const user = {
        id: req.user?.id,
        name: req.user?.name,
        role: req.user?.role,
        clientId: req.user?.clientId,
        companyId: req.headers['company'],
        baseUrl: getBaseUrl(req),
    };

    return await assessmentService.auditParameters(req.params.id, items, user);
}));

router.put('/update-assessment/:id', uploadDocument.array('files'), requestHandler(async (req) => {
    const payload = parseAssessmentPayload(req.body);
    const user = {
        id: req.user?.id,
        name: req.user?.name,
        role: req.user?.role,
        clientId: req.user?.clientId,
        baseUrl: getBaseUrl(req),
    };

    return await assessmentService.updateAssessment(req.params.id, payload, user);
}));

router.delete(['/delete-assessment/:id?', '/delete-assessment'], requestHandler(async (req) => {
    let ids = [];
    if (Array.isArray(req.body?.ids)) {
        ids = req.body.ids.map(id => typeof id === 'string' ? id.trim() : id).filter(Boolean);
    } else if (Array.isArray(req.body)) {
        ids = req.body.map(id => typeof id === 'string' ? id.trim() : id).filter(Boolean);
    } else if (req.body?.id) {
        ids = [String(req.body.id).trim()];
    } else if (req.params?.id) {
        ids = [String(req.params.id).trim()];
    } else if (req.query?.id) {
        ids = [String(req.query.id).trim()];
    }

    if (ids.length === 0) {
        throw AppError.badRequest('No valid Assessment ID(s) provided');
    }

    const user = {
        id: req.user?.id,
        name: req.user?.name,
        role: req.user?.role,
        clientId: req.user?.clientId,
    };

    return await assessmentService.deleteAssessment(ids, user);
}));

/**
 * @swagger
 * /assessment/reports/lsp-assessment:
 *   get:
 *     summary: Fetch LSP Assessment Report or List by Date Range (JSON or Excel)
 *     description: If id is provided, generates the full report. If fromDate & toDate are provided without id, lists matching assessments with scores and stars.
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: query
 *         name: id
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Assessment Header ID (for single assessment report)
 *       - in: query
 *         name: fromDate
 *         required: false
 *         schema:
 *           type: string
 *           format: date
 *           example: "2026-01-01"
 *         description: Start date filter (YYYY-MM-DD)
 *       - in: query
 *         name: toDate
 *         required: false
 *         schema:
 *           type: string
 *           format: date
 *           example: "2026-12-31"
 *         description: End date filter (YYYY-MM-DD)
 *       - in: query
 *         name: lspId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Filter by LSP / assesmentOf Shipper ID
 *       - in: query
 *         name: serviceId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: subServiceId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: format
 *         required: false
 *         schema:
 *           type: string
 *           enum: [json, excel, pdf]
 *         description: Set to excel to download XLSX file, or pdf to download PDF file
 *       - in: query
 *         name: page
 *         required: false
 *         schema:
 *           type: integer
 *           example: 1
 *       - in: query
 *         name: limit
 *         required: false
 *         schema:
 *           type: integer
 *           example: 50
 *     responses:
 *       200:
 *         description: LSP Assessment Report or List fetched successfully
 *
 * /assessment/reports/lsp-assessment/{id}:
 *   get:
 *     summary: Fetch single LSP Assessment Report by path ID (JSON or Excel)
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Assessment Header ID
 *       - in: query
 *         name: format
 *         required: false
 *         schema:
 *           type: string
 *           enum: [json, excel, pdf]
 *         description: Set to excel to download XLSX file, or pdf to download PDF file
 *     responses:
 *       200:
 *         description: LSP Assessment Report fetched successfully
 *
 * /assessment/reports/lsp-assessment:
 *   post:
 *     summary: Fetch LSP Assessment Report or List via POST (JSON or Excel)
 *     description: Provide id to generate a single report, or provide fromDate & toDate to filter and list assessments.
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               id:
 *                 type: string
 *                 format: uuid
 *                 description: Assessment Header ID (for single assessment report)
 *               fromDate:
 *                 type: string
 *                 format: date
 *                 example: "2026-01-01"
 *                 description: Start date filter (YYYY-MM-DD)
 *               toDate:
 *                 type: string
 *                 format: date
 *                 example: "2026-12-31"
 *                 description: End date filter (YYYY-MM-DD)
 *               lspId:
 *                 type: string
 *                 format: uuid
 *                 description: Filter by LSP / assesmentOf Shipper ID
 *               serviceId:
 *                 type: string
 *                 format: uuid
 *               subServiceId:
 *                 type: string
 *                 format: uuid
 *               format:
 *                 type: string
 *                 enum: [json, excel, pdf]
 *                 description: Set to excel to download XLSX file, or pdf to download PDF file
 *               page:
 *                 type: integer
 *                 example: 1
 *               limit:
 *                 type: integer
 *                 example: 50
 *     responses:
 *       200:
 *         description: LSP Assessment Report or List fetched successfully
 */
router.get(['/reports/lsp-assessment/:id', '/reports/lsp-assessment'], requestHandler(async (req, res) => {
    const assessmentId = req.params?.id || req.query?.id || req.body?.id;
    const format = String(req.query?.format || req.body?.format || '').toLowerCase();
    const returnUrl = req.query?.returnUrl === 'true' || req.query?.save === 'true';
    const fromDate = req.query?.fromDate || req.body?.fromDate;
    const toDate = req.query?.toDate || req.body?.toDate;

    if (!assessmentId && (fromDate || toDate || !req.params?.id)) {
        const isExport = format === 'excel' || format === 'pdf';
        const listResult = await assessmentReportService.getLspAssessmentList({
            fromDate,
            toDate,
            lspId: req.query?.lspId || req.body?.lspId,
            serviceId: req.query?.serviceId || req.body?.serviceId,
            subServiceId: req.query?.subServiceId || req.body?.subServiceId,
            page: req.query?.page || req.body?.page,
            limit: isExport ? 10000 : (req.query?.limit || req.body?.limit),
        }, req.user);

        if (format === 'excel') {
            const wb = await assessmentReportService.buildLspAssessmentListWorkbook(listResult, { fromDate, toDate });
            if (returnUrl) {
                const fileUrl = await assessmentReportService.saveExcelReport(wb, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`);
                return {
                    message: 'Excel report generated successfully',
                    data: {
                        fileUrl,
                        downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                        fileName: path.basename(fileUrl),
                        totalRecords: listResult.data?.totalRecords || 0,
                    },
                };
            }
            return await assessmentReportService.streamExcelResponse(wb, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`, res);
        }

        if (format === 'pdf') {
            const doc = await assessmentReportService.buildLspAssessmentListPdf(listResult, { fromDate, toDate });
            if (returnUrl) {
                const fileUrl = await assessmentReportService.savePdfReport(doc, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`);
                return {
                    message: 'PDF report generated successfully',
                    data: {
                        fileUrl,
                        downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                        fileName: path.basename(fileUrl),
                        totalRecords: listResult.data?.totalRecords || 0,
                    },
                };
            }
            return await assessmentReportService.streamPdfResponse(doc, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`, res);
        }

        return listResult;
    }

    if (!assessmentId) {
        throw AppError.badRequest('Assessment ID or date range (fromDate & toDate) is required');
    }

    const data = await assessmentReportService.getLspAssessmentReport(assessmentId, req.user);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildLspAssessmentReportWorkbook(data);
        if (returnUrl) {
            const fileUrl = await assessmentReportService.saveExcelReport(wb, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`);
            return {
                message: 'Excel report generated successfully',
                data: {
                    fileUrl,
                    downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                    fileName: path.basename(fileUrl),
                },
            };
        }
        return await assessmentReportService.streamExcelResponse(wb, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`, res);
    }
    if (format === 'pdf') {
        const doc = await assessmentReportService.buildLspAssessmentReportPdf(data);
        if (returnUrl) {
            const fileUrl = await assessmentReportService.savePdfReport(doc, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`);
            return {
                message: 'PDF report generated successfully',
                data: {
                    fileUrl,
                    downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                    fileName: path.basename(fileUrl),
                },
            };
        }
        return await assessmentReportService.streamPdfResponse(doc, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`, res);
    }

    return data;
}));

router.post(['/reports/lsp-assessment/:id?', '/reports/lsp-assessment'], requestHandler(async (req, res) => {
    const assessmentId = req.params?.id || req.body?.id || req.query?.id;
    const format = String(req.body?.format || req.query?.format || '').toLowerCase();
    const stream = req.body?.stream === true || req.query?.stream === 'true';
    const fromDate = req.body?.fromDate || req.query?.fromDate;
    const toDate = req.body?.toDate || req.query?.toDate;

    if (!assessmentId && (fromDate || toDate || !req.params?.id)) {
        const isExport = format === 'excel' || format === 'pdf';
        const listResult = await assessmentReportService.getLspAssessmentList({
            fromDate,
            toDate,
            lspId: req.body?.lspId || req.query?.lspId,
            serviceId: req.body?.serviceId || req.query?.serviceId,
            subServiceId: req.body?.subServiceId || req.query?.subServiceId,
            page: req.body?.page || req.query?.page,
            limit: isExport ? 10000 : (req.body?.limit || req.query?.limit),
        }, req.user);

        if (format === 'excel') {
            const wb = await assessmentReportService.buildLspAssessmentListWorkbook(listResult, { fromDate, toDate });
            if (stream) {
                return await assessmentReportService.streamExcelResponse(wb, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`, res);
            }
            const fileUrl = await assessmentReportService.saveExcelReport(wb, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`);
            return {
                message: 'Excel report generated successfully',
                data: {
                    fileUrl,
                    downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                    fileName: path.basename(fileUrl),
                    totalRecords: listResult.data?.totalRecords || 0,
                },
            };
        }

        if (format === 'pdf') {
            const doc = await assessmentReportService.buildLspAssessmentListPdf(listResult, { fromDate, toDate });
            if (stream) {
                return await assessmentReportService.streamPdfResponse(doc, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`, res);
            }
            const fileUrl = await assessmentReportService.savePdfReport(doc, `LSP_Assessments_${fromDate || 'all'}_${toDate || 'all'}`);
            return {
                message: 'PDF report generated successfully',
                data: {
                    fileUrl,
                    downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                    fileName: path.basename(fileUrl),
                    totalRecords: listResult.data?.totalRecords || 0,
                },
            };
        }

        return listResult;
    }

    if (!assessmentId) {
        throw AppError.badRequest('Assessment ID or date range (fromDate & toDate) is required');
    }

    const data = await assessmentReportService.getLspAssessmentReport(assessmentId, req.user);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildLspAssessmentReportWorkbook(data);
        if (stream) {
            return await assessmentReportService.streamExcelResponse(wb, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`, res);
        }
        const fileUrl = await assessmentReportService.saveExcelReport(wb, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`);
        return {
            message: 'Excel report generated successfully',
            data: {
                fileUrl,
                downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                fileName: path.basename(fileUrl),
            },
        };
    }
    if (format === 'pdf') {
        const doc = await assessmentReportService.buildLspAssessmentReportPdf(data);
        if (stream) {
            return await assessmentReportService.streamPdfResponse(doc, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`, res);
        }
        const fileUrl = await assessmentReportService.savePdfReport(doc, `LSP_Assessment_Report_${data.header.assessmentNo || assessmentId}`);
        return {
            message: 'PDF report generated successfully',
            data: {
                fileUrl,
                downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                fileName: path.basename(fileUrl),
            },
        };
    }

    return data;
}));

/**
 * @swagger
 * /assessment/reports/lsp-gap/{id}:
 *   get:
 *     summary: Fetch LSP Gap Report (Parameters where rating < 6)
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Assessment Header ID
 *       - in: query
 *         name: format
 *         schema:
 *           type: string
 *           enum: [json, excel]
 *         description: Set to excel to download XLSX file
 *     responses:
 *       200:
 *         description: LSP Gap Report fetched successfully
 *
 * /assessment/reports/lsp-gap:
 *   post:
 *     summary: Fetch LSP Gap Report via POST (JSON or Excel)
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - id
 *             properties:
 *               id:
 *                 type: string
 *                 format: uuid
 *                 description: Assessment Header ID
 *               format:
 *                 type: string
 *                 enum: [json, excel]
 *                 description: Set to excel to download XLSX file
 *     responses:
 *       200:
 *         description: LSP Gap Report fetched successfully
 */
router.get(['/reports/lsp-gap/:id', '/reports/lsp-gap'], requestHandler(async (req, res) => {
    const assessmentId = req.params.id || req.query.id || req.body?.id;
    const format = String(req.query.format || req.body?.format || '').toLowerCase();
    const data = await assessmentReportService.getLspGapReport(assessmentId, req.user);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildLspGapReportWorkbook(data);
        return await assessmentReportService.streamExcelResponse(wb, `LSP_Gap_Report_${data.header.assessmentNo || assessmentId}`, res);
    }

    return data;
}));

router.post(['/reports/lsp-gap/:id?', '/reports/lsp-gap'], requestHandler(async (req, res) => {
    const assessmentId = req.params.id || req.body?.id || req.query.id;
    const format = String(req.body?.format || req.query.format || '').toLowerCase();
    const data = await assessmentReportService.getLspGapReport(assessmentId, req.user);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildLspGapReportWorkbook(data);
        return await assessmentReportService.streamExcelResponse(wb, `LSP_Gap_Report_${data.header.assessmentNo || assessmentId}`, res);
    }

    return data;
}));

/**
 * @swagger
 * /assessment/reports/lsp-certificate/{id}:
 *   get:
 *     summary: Fetch LSP Certificate with Core Parameters Weighted Scores & Rating
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Assessment Header ID
 *       - in: query
 *         name: format
 *         schema:
 *           type: string
 *           enum: [json, excel]
 *         description: Set to excel to download XLSX file
 *     responses:
 *       200:
 *         description: LSP Certificate fetched successfully
 *
 * /assessment/reports/lsp-certificate:
 *   post:
 *     summary: Fetch LSP Certificate via POST with optional custom weightages (JSON or Excel)
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - id
 *             properties:
 *               id:
 *                 type: string
 *                 format: uuid
 *                 description: Assessment Header ID
 *               format:
 *                 type: string
 *                 enum: [json, excel]
 *               weightages:
 *                 type: object
 *                 description: 'Optional override for Core Group weights (e.g. 1: 40, 2: 25, 3: 0, 4: 20, 5: 15)'
 *     responses:
 *       200:
 *         description: LSP Certificate fetched successfully
 */
router.get(['/reports/lsp-certificate/:id', '/reports/lsp-certificate'], requestHandler(async (req, res) => {
    const assessmentId = req.params.id || req.query.id || req.body?.id;
    const format = String(req.query.format || req.body?.format || '').toLowerCase();
    const customWeights = req.query.weightages;
    const data = await assessmentReportService.getLspCertificate(assessmentId, req.user, customWeights);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildLspCertificateWorkbook(data);
        return await assessmentReportService.streamExcelResponse(wb, `LSP_Certificate_${data.header.assessmentNo || assessmentId}`, res);
    }

    return data;
}));

router.post(['/reports/lsp-certificate/:id?', '/reports/lsp-certificate'], requestHandler(async (req, res) => {
    const assessmentId = req.params.id || req.body?.id || req.query.id;
    const format = String(req.body?.format || req.query.format || '').toLowerCase();
    const customWeights = req.body?.weightages || req.query.weightages;
    const data = await assessmentReportService.getLspCertificate(assessmentId, req.user, customWeights);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildLspCertificateWorkbook(data);
        return await assessmentReportService.streamExcelResponse(wb, `LSP_Certificate_${data.header.assessmentNo || assessmentId}`, res);
    }

    return data;
}));

/**
 * @swagger
 * /assessment/reports/shipper:
 *   post:
 *     summary: Search and Rank LSPs for Shipper Report based on Core Parameter Weights
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               serviceId:
 *                 type: string
 *                 format: uuid
 *                 description: Service Master ID filter
 *               subServiceIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: uuid
 *                 description: Sub Service Master IDs filter
 *               domainIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: uuid
 *                 description: Domain General Code IDs filter
 *               weightages:
 *                 type: object
 *                 properties:
 *                   statutoryBharat:
 *                     type: number
 *                     example: 40
 *                   sectorMandatory:
 *                     type: number
 *                     example: 25
 *                   statutoryGlobal:
 *                     type: number
 *                     example: 0
 *                   sectorPreferred:
 *                     type: number
 *                     example: 20
 *                   clientSpecific:
 *                     type: number
 *                     example: 15
 *               format:
 *                 type: string
 *                 enum: [json, excel]
 *                 description: Set to excel to download XLSX file
 *     responses:
 *       200:
 *         description: Ranked LSP list fetched successfully
 *   get:
 *     summary: Search and Rank LSPs for Shipper Report via GET
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: query
 *         name: serviceId
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: subServiceIds
 *         schema:
 *           type: string
 *         description: Comma-separated Sub Service IDs
 *       - in: query
 *         name: domainIds
 *         schema:
 *           type: string
 *         description: Comma-separated Domain IDs
 *       - in: query
 *         name: format
 *         schema:
 *           type: string
 *           enum: [json, excel]
 *     responses:
 *       200:
 *         description: Ranked LSP list fetched successfully
 */
router.post(['/reports/shipper', '/reports/shipper-report'], requestHandler(async (req, res) => {
    const filters = {
        serviceId: req.body?.serviceId || req.query?.serviceId,
        subServiceIds: req.body?.subServiceIds || (req.query?.subServiceIds ? req.query.subServiceIds.split(',') : []),
        domainIds: req.body?.domainIds || (req.query?.domainIds ? req.query.domainIds.split(',') : []),
        weightages: req.body?.weightages || req.query?.weightages || {},
    };
    const format = String(req.body?.format || req.query?.format || '').toLowerCase();
    const data = await assessmentReportService.getShipperReport(filters, req.user);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildShipperReportWorkbook(data);
        return await assessmentReportService.streamExcelResponse(wb, 'Shipper_Report', res);
    }

    return data;
}));

router.get(['/reports/shipper', '/reports/shipper-report'], requestHandler(async (req, res) => {
    const filters = {
        serviceId: req.query?.serviceId,
        subServiceIds: req.query?.subServiceIds ? req.query.subServiceIds.split(',') : [],
        domainIds: req.query?.domainIds ? req.query.domainIds.split(',') : [],
        weightages: req.query?.weightages ? JSON.parse(req.query.weightages) : {},
    };
    const format = String(req.query?.format || '').toLowerCase();
    const data = await assessmentReportService.getShipperReport(filters, req.user);

    if (format === 'excel') {
        const wb = await assessmentReportService.buildShipperReportWorkbook(data);
        return await assessmentReportService.streamExcelResponse(wb, 'Shipper_Report', res);
    }

    return data;
}));

module.exports = router;
