'use strict';

const path = require('path');
const router = require('express').Router();
const prisma = require('../../../shared/prisma/prisma');
const AppError = require('../../../shared/errors/AppError');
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
    validateUpdateActionPlan,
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
 *         selfRating:
 *           type: number
 *           nullable: true
 *           example: 4
 *         selfRemarks:
 *           type: string
 *           nullable: true
 *           example: "Self-assessed as compliant"
 *         actionPlan:
 *           type: string
 *           nullable: true
 *           example: "Schedule driver license renewal audit within 30 days"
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
 *         selfRating:
 *           type: number
 *           nullable: true
 *           example: 4
 *         selfRemarks:
 *           type: string
 *           nullable: true
 *           example: "Self-assessed as compliant"
 *         actionPlan:
 *           type: string
 *           nullable: true
 *           example: "Schedule driver license renewal audit within 30 days"
 *         status:
 *           type: string
 *           example: "Audited"
 *
 *     AssessmentDashboardRequest:
 *       type: object
 *       properties:
 *         fromDate:
 *           type: string
 *           format: date
 *           example: "2026-06-01"
 *           description: Filter assessments created on or after this date (YYYY-MM-DD in Asia/Kolkata)
 *         toDate:
 *           type: string
 *           format: date
 *           example: "2026-12-31"
 *           description: Filter assessments created on or before this date (YYYY-MM-DD in Asia/Kolkata)
 *         clientId:
 *           type: integer
 *           example: 1001
 *         companyId:
 *           type: string
 *           format: uuid
 *         serviceId:
 *           type: string
 *           format: uuid
 *         domainId:
 *           type: string
 *           format: uuid
 *         status:
 *           type: string
 *           example: "In Progress"
 *         auditorId:
 *           type: string
 *           format: uuid
 *
 *     AssessmentDashboardResponse:
 *       type: object
 *       properties:
 *         kpis:
 *           type: object
 *           properties:
 *             totalAssessments:
 *               type: integer
 *               example: 48
 *             pendingRequests:
 *               type: integer
 *               example: 18
 *             inProgressCount:
 *               type: integer
 *               example: 10
 *             completedAssessments:
 *               type: integer
 *               example: 20
 *             overdueCount:
 *               type: integer
 *               example: 5
 *             auditorAssigned:
 *               type: integer
 *               example: 11
 *             auditorAssignmentPending:
 *               type: integer
 *               example: 7
 *             totalSeenByShipper:
 *               type: integer
 *               example: 0
 *             avgRating:
 *               type: number
 *               example: 7.6
 *         statusBreakdown:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *               count:
 *                 type: integer
 *         assessmentRequestsPending:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               serviceId:
 *                 type: string
 *                 nullable: true
 *               service:
 *                 type: string
 *               subServiceId:
 *                 type: string
 *                 nullable: true
 *               subService:
 *                 type: string
 *               noOfAssessment:
 *                 type: integer
 *               auditorAssigned:
 *                 type: integer
 *               auditorAssignmentPending:
 *                 type: integer
 *         topShippers:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               shipperId:
 *                 type: string
 *               shipperName:
 *                 type: string
 *               noOfAssessmentRequested:
 *                 type: integer
 *               noOfAssessmentSeen:
 *                 type: integer
 *         topLspAssessed:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               lspId:
 *                 type: string
 *               lspName:
 *                 type: string
 *               noOfAssessmentDone:
 *                 type: integer
 *               noOfAssessmentSeenByShipper:
 *                 type: integer
 *               avgRating:
 *                 type: number
 *         upcomingOrOverdue:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               id:
 *                 type: string
 *               assessmentNo:
 *                 type: string
 *               assesmentOf:
 *                 type: string
 *               service:
 *                 type: string
 *               status:
 *                 type: string
 *               toBeCompletedBy:
 *                 type: string
 *                 nullable: true
 *               isOverdue:
 *                 type: boolean
 *               completionPercent:
 *                 type: number
 *
 * /assessment/dashboard-assessment:
 *   post:
 *     summary: Get assessment analytics and dashboard metrics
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
 *             $ref: '#/components/schemas/AssessmentDashboardRequest'
 *     responses:
 *       200:
 *         description: Assessment dashboard metrics fetched successfully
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
 *                   example: Assessment dashboard fetched successfully
 *                 data:
 *                   $ref: '#/components/schemas/AssessmentDashboardResponse'
 *
 * /assessment/assigned-clients:
 *   get:
 *     summary: Get unique clients for assessments assigned to the logged-in auditor
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     responses:
 *       200:
 *         description: Unique assigned clients fetched successfully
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
 * /assessment/update-action-plan:
 *   post:
 *     summary: Update only actionPlan for assessment parameters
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
 *             required: [assessmentId, parameters]
 *             properties:
 *               assessmentId:
 *                 type: string
 *                 format: uuid
 *               parameters:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [id, actionPlan]
 *                   properties:
 *                     id:
 *                       type: string
 *                       format: uuid
 *                     actionPlan:
 *                       type: string
 *                       nullable: true
 *     responses:
 *       200:
 *         description: Action plan updated successfully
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
            shipperTypeId: true,
            shipperType: {
                select: {
                    id: true,
                    codeValue: true,
                    description: true,
                },
            },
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
    auditors: {
        where: { deleted: false },
        include: {
            auditor: {
                select: {
                    id: true,
                    name: true,
                    email: true,
                    mobile: true,
                    role: true,
                },
            },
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

    // Check if role in header or user role is LSP Assessor
    const headerRole = String(
        req.headers['role'] ||
        req.headers['rolename'] ||
        req.headers['role-name'] ||
        req.headers['role_name'] ||
        ''
    ).trim();

    const userRoleStr = String(req.user?.role || req.user?.defaultRoleName || '').trim().toLowerCase();
    let isLspAssessor =
        userRoleStr === 'lsp assessor' ||
        userRoleStr.includes('assessor') ||
        headerRole.toLowerCase() === 'lsp assessor' ||
        headerRole.toLowerCase().includes('assessor');

    if (!isLspAssessor && /^[0-9a-fA-F-]{36}$/.test(headerRole)) {
        try {
            const roleDoc = await prisma.MST_GBL_Role.findUnique({
                where: { id: headerRole },
                select: { roleName: true },
            });
            if (roleDoc?.roleName && (roleDoc.roleName.toLowerCase() === 'lsp assessor' || roleDoc.roleName.toLowerCase().includes('assessor'))) {
                isLspAssessor = true;
            }
        } catch (_) {}
    }

    const isAdmin = !isLspAssessor && (isSuperAdmin || isClient1000Or1001 || role.includes('admin') || req.user?.isAdmin === true);

    if (isLspAssessor) {
        // LSP Assessor must only see their own requests as an auditor
        if (req.body.filters?.clientId !== undefined) {
            req.body.clientId = req.body.filters.clientId;
        } else if (req.body.clientId !== undefined) {
            req.body.clientId = req.body.clientId;
        } else {
            delete req.body.clientId;
        }

        if (req.body.filters?.companyId !== undefined) {
            req.body.companyId = req.body.filters.companyId;
        } else if (req.body.companyId !== undefined) {
            req.body.companyId = req.body.companyId;
        } else {
            delete req.body.companyId;
        }
    } else if (isSuperAdmin || isClient1000Or1001) {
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

    if (isLspAssessor && req.user?.id) {
        req.body._rawWhere = {
            ...(req.body._rawWhere || {}),
            AND: [
                ...((req.body._rawWhere && Array.isArray(req.body._rawWhere.AND)) ? req.body._rawWhere.AND : []),
                {
                    auditors: { some: { auditorId: req.user.id } },
                },
            ],
        };
    } else if (!isAdmin && req.user?.id) {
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
                { createdAt: dateCondition },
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

router.post('/dashboard-assessment', requestHandler(async (req) => {
    const headerRole = req.headers['role'] || req.headers['rolename'] || req.headers['role-name'] || req.headers['role_name'] || '';
    return await assessmentService.getAssessmentDashboard(req.body || {}, req.user || {}, headerRole);
}));

router.get('/assigned-clients', requestHandler(async (req) => {
    const clients = await assessmentService.getAssignedClients(req.user);
    return {
        message: 'Data Get Successfully',
        data: clients,
    };
}));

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

router.post('/update-action-plan', requestHandler(async (req) => {
    const { assessmentId, parameters } = validateUpdateActionPlan(req.body);

    const user = {
        id: req.user?.id,
        name: req.user?.name,
        role: req.user?.role,
        clientId: req.user?.clientId,
        companyId: req.headers['company'],
        baseUrl: getBaseUrl(req),
    };

    return await assessmentService.updateParameterActionPlans(assessmentId, parameters, user);
}));

router.put('/update-assessment/:id', uploadDocument.any(), requestHandler(async (req) => {
    const payload = parseAssessmentPayload(req.body);
    let items = Array.isArray(payload.parameter)
        ? payload.parameter
        : (Array.isArray(payload.parameters) ? payload.parameters : null);
    if (items && req.files && req.files.length > 0) {
        items = mapUploadedFilesToParameters(items, req.files, req.body.filesMeta);
        if (payload.parameter) payload.parameter = items;
        if (payload.parameters) payload.parameters = items;
    }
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
 *         name: clientId
 *         required: false
 *         schema:
 *           type: integer
 *           example: 1002
 *         description: Filter by Client ID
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
 *               clientId:
 *                 type: integer
 *                 example: 1002
 *                 description: Filter by Client ID
 *               assessmentNo:
 *                 type: string
 *                 description: Filter by Assessment No (or use filters.assessmentNo)
 *               filters:
 *                 type: object
 *                 additionalProperties: true
 *                 example:
 *                   assessmentNo: ["ASM20261200001"]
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
router.get(['/reports/lsp-assessment/:id', '/reports/lsp-assessment'], requestHandler((req, res) => handleAssessmentReportRequest(req, res, false, lspAssessmentReportConfig)));
router.post(['/reports/lsp-assessment/:id?', '/reports/lsp-assessment'], requestHandler((req, res) => handleAssessmentReportRequest(req, res, true, lspAssessmentReportConfig)));

/**
 * @swagger
 * /assessment/reports/lsp-gap/{id}:
 *   get:
 *     summary: Fetch LSP Gap Report (Parameters where rating < 6) or list assessments
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Assessment Header ID (optional when filtering by date range / list)
 *       - in: query
 *         name: fromDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Start date filter (YYYY-MM-DD)
 *       - in: query
 *         name: toDate
 *         schema:
 *           type: string
 *           format: date
 *         description: End date filter (YYYY-MM-DD)
 *       - in: query
 *         name: lspId
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: serviceId
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: subServiceId
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: clientId
 *         schema:
 *           type: integer
 *           example: 1002
 *         description: Filter by Client ID
 *       - in: query
 *         name: format
 *         schema:
 *           type: string
 *           enum: [json, excel, pdf]
 *         description: Set to excel to download XLSX file, or pdf to download PDF file
 *       - in: query
 *         name: returnUrl
 *         schema:
 *           type: boolean
 *         description: When true, saves file and returns URL instead of streaming binary
 *     responses:
 *       200:
 *         description: LSP Gap Report or List fetched successfully
 *
 * /assessment/reports/lsp-gap:
 *   post:
 *     summary: Fetch LSP Gap Report or List via POST (JSON, Excel, or PDF)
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
 *                 description: Assessment Header ID (for single assessment gap report)
 *               fromDate:
 *                 type: string
 *                 format: date
 *               toDate:
 *                 type: string
 *                 format: date
 *               lspId:
 *                 type: string
 *                 format: uuid
 *               serviceId:
 *                 type: string
 *                 format: uuid
 *               subServiceId:
 *                 type: string
 *                 format: uuid
 *               clientId:
 *                 type: integer
 *                 example: 1002
 *                 description: Filter by Client ID
 *               assessmentNo:
 *                 type: string
 *                 description: Filter by Assessment No (or use filters.assessmentNo)
 *               filters:
 *                 type: object
 *                 additionalProperties: true
 *                 example:
 *                   assessmentNo: ["ASM20261200001"]
 *               format:
 *                 type: string
 *                 enum: [json, excel, pdf]
 *                 description: Set to excel to download XLSX file, or pdf to download PDF file
 *               stream:
 *                 type: boolean
 *                 description: When true, streams binary file instead of returning fileUrl
 *               page:
 *                 type: integer
 *                 example: 1
 *               limit:
 *                 type: integer
 *                 example: 50
 *     responses:
 *       200:
 *         description: LSP Gap Report or List fetched successfully
 */
const exportReportResponse = async ({ req, res, format, shouldStream, fileBaseName, buildWb, buildPdf, extraData = {} }) => {
    if (format === 'excel') {
        const wb = await buildWb();
        if (shouldStream) {
            return await assessmentReportService.streamExcelResponse(wb, fileBaseName, res);
        }
        const fileUrl = await assessmentReportService.saveExcelReport(wb, fileBaseName);
        return {
            message: 'Excel report generated successfully',
            data: {
                fileUrl,
                downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                fileName: path.basename(fileUrl),
                ...extraData,
            },
        };
    }

    if (format === 'pdf') {
        const doc = await buildPdf();
        if (shouldStream) {
            return await assessmentReportService.streamPdfResponse(doc, fileBaseName, res);
        }
        const fileUrl = await assessmentReportService.savePdfReport(doc, fileBaseName);
        return {
            message: 'PDF report generated successfully',
            data: {
                fileUrl,
                downloadUrl: `${req.protocol}://${req.get('host')}${fileUrl}`,
                fileName: path.basename(fileUrl),
                ...extraData,
            },
        };
    }

    return null;
};

const parseFiltersObject = (val) => {
    if (!val) return {};
    if (typeof val === 'string') {
        try {
            const parsed = JSON.parse(val);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (_) {
            return {};
        }
    }
    return (typeof val === 'object' && !Array.isArray(val)) ? val : {};
};

const resolveRequestedFormat = (pick, defaultFormat = '') => {
    const isBoolTrue = (val) => val === true || String(val).toLowerCase() === 'true';
    if (isBoolTrue(pick('pdf')) || isBoolTrue(pick('Pdf'))) return 'pdf';
    if (isBoolTrue(pick('excel')) || isBoolTrue(pick('Excel'))) return 'excel';
    return String(pick('format') || defaultFormat || '').toLowerCase();
};

const handleAssessmentReportRequest = async (req, res, isPost, config) => {
    const srcPrimary = isPost ? req.body : req.query;
    const srcFallback = isPost ? req.query : req.body;
    const primaryFilters = parseFiltersObject(srcPrimary?.filters);
    const fallbackFilters = parseFiltersObject(srcFallback?.filters);
    const mergedFilters = { ...fallbackFilters, ...primaryFilters };
    const pick = (key) => srcPrimary?.[key] ?? primaryFilters?.[key] ?? srcFallback?.[key] ?? fallbackFilters?.[key];

    const assessmentId = req.params?.id || pick('id') || pick('assessmentId');
    const rawFormat = pick('format');
    const format = resolveRequestedFormat(pick, config.defaultFormat);
    if (
        format &&
        format !== 'json' &&
        Array.isArray(config.allowedExportFormats) &&
        !config.allowedExportFormats.includes(format)
    ) {
        throw AppError.badRequest(
            `${rawFormat || format} format is not supported for ${config.listTitle || 'this report'}. Only ${config.allowedExportFormats.map((f) => f.toUpperCase()).join(', ')} format is supported.`
        );
    }
    const shouldStream = isPost
        ? (req.body?.stream === true || req.query?.stream === 'true')
        : !(req.query?.returnUrl === 'true' || req.query?.save === 'true');

    const fromDate = pick('fromDate');
    const toDate = pick('toDate');

    if (!assessmentId && (fromDate || toDate || !req.params?.id)) {
        const isExport = format === 'excel' || format === 'pdf';
        const listResult = await assessmentReportService.getLspAssessmentList({
            fromDate,
            toDate,
            lspId: pick('lspId'),
            serviceId: pick('serviceId'),
            subServiceId: pick('subServiceId'),
            clientId: pick('clientId'),
            assessmentNo: pick('assessmentNo'),
            weightages: pick('weightages'),
            coreParameters: pick('coreParameters'),
            filters: mergedFilters,
            format,
            includeDetails: isExport || pick('includeDetails') === true || pick('includeDetails') === 'true',
            reportType: config.reportType || 'assessment',
            page: pick('page'),
            limit: isExport ? 10000 : pick('limit'),
        }, req.user);

        const exported = await exportReportResponse({
            req,
            res,
            format,
            shouldStream,
            fileBaseName: `${config.listFilePrefix}_${fromDate || 'all'}_${toDate || 'all'}`,
            buildWb: () => assessmentReportService.buildLspAssessmentListWorkbook(listResult, { fromDate, toDate }, config.listTitle),
            buildPdf: async () => {
                if (typeof config.buildListPdf === 'function') {
                    return await config.buildListPdf(listResult, pick('weightages'), req.user);
                }
                return await assessmentReportService.buildLspAssessmentListPdf(listResult, { fromDate, toDate }, config.listTitle);
            },
            extraData: { totalRecords: listResult.data?.totalRecords || 0 },
        });
        return exported || listResult;
    }

    if (!assessmentId) {
        throw AppError.badRequest('Assessment ID or date range (fromDate & toDate) is required');
    }

    const customWeightsInput = pick('weightages') ?? pick('coreParameters');
    const data = await config.fetchReport(assessmentId, req.user, customWeightsInput, format);
    const exported = await exportReportResponse({
        req,
        res,
        format,
        shouldStream,
        fileBaseName: `${config.singleFilePrefix}_${data.header?.assessmentNo || data.assessmentNo || assessmentId}`,
        buildWb: () => config.buildWorkbook(data),
        buildPdf: () => config.buildPdf(data),
    });
    return exported || data;
};

const lspAssessmentReportConfig = {
    reportType: 'assessment',
    listTitle: 'LSP ASSESSMENTS REPORT',
    listFilePrefix: 'LSP_Assessments',
    singleFilePrefix: 'LSP_Assessment_Report',
    fetchReport: (id, user) => assessmentReportService.getLspAssessmentReport(id, user),
    buildWorkbook: (data) => assessmentReportService.buildLspAssessmentReportWorkbook(data),
    buildPdf: (data) => assessmentReportService.buildLspAssessmentReportPdf(data),
};

const lspGapReportConfig = {
    reportType: 'gap',
    listTitle: 'LSP GAP REPORT',
    listFilePrefix: 'LSP_Gap_Assessments',
    singleFilePrefix: 'LSP_Gap_Report',
    fetchReport: (id, user) => assessmentReportService.getLspGapReport(id, user),
    buildWorkbook: (data) => assessmentReportService.buildLspGapReportWorkbook(data),
    buildPdf: (data) => assessmentReportService.buildLspGapReportPdf(data),
};

const lspCertificateReportConfig = {
    reportType: 'certificate',
    listTitle: 'LSP CERTIFICATE',
    listFilePrefix: 'LSP_Certificate_Assessments',
    singleFilePrefix: 'LSP_Certificate',
    defaultFormat: 'pdf',
    allowedExportFormats: ['pdf'],
    fetchReport: (id, user, customWeights, format) => assessmentReportService.getLspCertificate(id, user, customWeights, { format }),
    buildPdf: (data) => assessmentReportService.buildLspCertificatePdf(data),
    buildListPdf: async (listResult) => {
        const items = listResult.data?.data || [];
        return await assessmentReportService.buildLspCertificatePdf(items);
    },
};

router.get(['/reports/lsp-gap/:id', '/reports/lsp-gap'], requestHandler((req, res) => handleAssessmentReportRequest(req, res, false, lspGapReportConfig)));
router.post(['/reports/lsp-gap/:id?', '/reports/lsp-gap'], requestHandler((req, res) => handleAssessmentReportRequest(req, res, true, lspGapReportConfig)));

/**
 * @swagger
 * /assessment/reports/lsp-certificate/{id}:
 *   get:
 *     summary: Fetch LSP Certificate with Core Parameters Weighted Scores & Rating, or list assessments
 *     tags: [Assessment]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Assessment Header ID (optional when filtering by date range / list)
 *       - in: query
 *         name: fromDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: toDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: lspId
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: serviceId
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: subServiceId
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: weightages
 *         schema:
 *           type: string
 *         description: Optional JSON string overriding Core Group weights
 *       - in: query
 *         name: format
 *         schema:
 *           type: string
 *           enum: [pdf, json]
 *           default: pdf
 *         description: Generates certificate PDF by default (or JSON when format=json). Excel is not supported.
 *       - in: query
 *         name: returnUrl
 *         schema:
 *           type: boolean
 *         description: When true, saves file and returns URL instead of streaming binary
 *     responses:
 *       200:
 *         description: LSP Certificate PDF or JSON fetched successfully
 *
 * /assessment/reports/lsp-certificate:
 *   post:
 *     summary: Generate LSP Certificate PDF (single or list) via POST with optional custom weightages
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
 *                 description: Assessment Header ID
 *               fromDate:
 *                 type: string
 *                 format: date
 *               toDate:
 *                 type: string
 *                 format: date
 *               lspId:
 *                 type: string
 *                 format: uuid
 *               serviceId:
 *                 type: string
 *                 format: uuid
 *               subServiceId:
 *                 type: string
 *                 format: uuid
 *               clientId:
 *                 type: integer
 *                 example: 1002
 *                 description: Filter by Client ID
 *               assessmentNo:
 *                 type: string
 *                 description: Filter by Assessment No (or use filters.assessmentNo)
 *               filters:
 *                 type: object
 *                 additionalProperties: true
 *                 example:
 *                   assessmentNo: ["ASM20261200001"]
 *               format:
 *                 type: string
 *                 enum: [pdf, json]
 *                 default: pdf
 *                 description: Certificate PDF is generated by default (pass json for raw JSON data; Excel is not supported)
 *               stream:
 *                 type: boolean
 *                 description: When true, streams binary file instead of returning fileUrl
 *               weightages:
 *                 type: object
 *                 description: 'Optional override for Core Group weights (e.g. 1: 40, 2: 25, 3: 0, 4: 20, 5: 15)'
 *               page:
 *                 type: integer
 *                 example: 1
 *               limit:
 *                 type: integer
 *                 example: 50
 *     responses:
 *       200:
 *         description: LSP Certificate or List fetched successfully
 */
router.get(['/reports/lsp-certificate/:id', '/reports/lsp-certificate'], requestHandler((req, res) => handleAssessmentReportRequest(req, res, false, lspCertificateReportConfig)));
router.post(['/reports/lsp-certificate/:id?', '/reports/lsp-certificate'], requestHandler((req, res) => handleAssessmentReportRequest(req, res, true, lspCertificateReportConfig)));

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
 *               coreParameters:
 *                 type: array
 *                 description: Optional array of core parameter group weightages & remarks
 *                 items:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                       format: uuid
 *                     codeValue:
 *                       type: string
 *                     weightage:
 *                       type: number
 *                     remarks:
 *                       type: string
 *               selectedAssessmentId:
 *                 type: string
 *                 format: uuid
 *                 description: Optional Assessment ID to include the Selected LSP Certificate inline
 *               format:
 *                 type: string
 *                 enum: [json, excel, pdf]
 *                 description: Set to excel to download XLSX file, or pdf to download PDF file
 *               stream:
 *                 type: boolean
 *                 description: When true, streams binary file instead of returning fileUrl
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
 *         name: weightages
 *         schema:
 *           type: string
 *         description: Optional JSON string overriding Core Group weights
 *       - in: query
 *         name: selectedAssessmentId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Optional Assessment ID to include the Selected LSP Certificate inline
 *       - in: query
 *         name: format
 *         schema:
 *           type: string
 *           enum: [json, excel, pdf]
 *       - in: query
 *         name: returnUrl
 *         schema:
 *           type: boolean
 *         description: When true, saves file and returns URL instead of streaming binary
 *     responses:
 *       200:
 *         description: Ranked LSP list fetched successfully
 */
const handleShipperReportRequest = async (req, res, isPost) => {
    const srcPrimary = isPost ? req.body : req.query;
    const srcFallback = isPost ? req.query : req.body;
    const primaryFilters = parseFiltersObject(srcPrimary?.filters);
    const fallbackFilters = parseFiltersObject(srcFallback?.filters);
    const mergedFilters = { ...fallbackFilters, ...primaryFilters };
    const pick = (key) => srcPrimary?.[key] ?? primaryFilters?.[key] ?? srcFallback?.[key] ?? fallbackFilters?.[key];

    const parseIds = (val) => {
        if (Array.isArray(val)) return val;
        if (typeof val === 'string' && val.trim()) return val.split(',').map((s) => s.trim()).filter(Boolean);
        return [];
    };

    const selectedAssessmentId = req.params?.id || pick('selectedAssessmentId') || pick('assessmentId') || pick('id');
    const assessmentNo = pick('assessmentNo');
    const format = resolveRequestedFormat(pick);
    const shouldStream = isPost
        ? (req.body?.stream === true || req.query?.stream === 'true')
        : !(req.query?.returnUrl === 'true' || req.query?.save === 'true');

    if (format === 'pdf' && (selectedAssessmentId || assessmentNo) && !pick('serviceId')) {
        const customWeightsInput = pick('weightages') ?? pick('coreParameters');
        if (selectedAssessmentId) {
            const certData = await assessmentReportService.getShipperSelectedCertificate(selectedAssessmentId, req.user, customWeightsInput);
            return await exportReportResponse({
                req,
                res,
                format: 'pdf',
                shouldStream,
                fileBaseName: `LSP_Certificate_${certData.assessmentNo || selectedAssessmentId}`,
                buildPdf: () => assessmentReportService.buildLspCertificatePdf(certData),
            });
        }

        const certList = await assessmentReportService.getShipperSelectedCertificatesByFilter({
            assessmentNo,
            clientId: pick('clientId'),
            fromDate: pick('fromDate'),
            toDate: pick('toDate'),
            filters: mergedFilters,
        }, req.user, customWeightsInput);

        const singleNo = certList.length === 1 ? certList[0].assessmentNo : null;
        return await exportReportResponse({
            req,
            res,
            format: 'pdf',
            shouldStream,
            fileBaseName: singleNo ? `LSP_Certificate_${singleNo}` : 'LSP_Certificate_Assessments',
            buildPdf: () => assessmentReportService.buildLspCertificatePdf(certList),
            extraData: { totalRecords: certList.length },
        });
    }

    const filters = {
        serviceId: pick('serviceId'),
        subServiceIds: parseIds(pick('subServiceIds')),
        domainIds: parseIds(pick('domainIds')),
        weightages: pick('weightages') || {},
        coreParameters: pick('coreParameters') || null,
        selectedAssessmentId,
        clientId: pick('clientId'),
    };

    const data = await assessmentReportService.getShipperReport(filters, req.user);
    const exported = await exportReportResponse({
        req,
        res,
        format,
        shouldStream,
        fileBaseName: 'Shipper_Report',
        buildWb: () => assessmentReportService.buildShipperReportWorkbook(data),
        buildPdf: () => assessmentReportService.buildShipperReportPdf(data),
    });
    return exported || data;
};

router.post(['/reports/shipper/:id?', '/reports/shipper-report/:id?'], requestHandler((req, res) => handleShipperReportRequest(req, res, true)));
router.get(['/reports/shipper/:id?', '/reports/shipper-report/:id?'], requestHandler((req, res) => handleShipperReportRequest(req, res, false)));

module.exports = router;
