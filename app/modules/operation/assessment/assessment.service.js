'use strict';

const prisma = require('../../../shared/prisma/prisma');
const AppError = require('../../../shared/errors/AppError');
const assessmentRepository = require('./assessment.repository');

const assessmentService = {};

function extractDocList(cleanDoc) {
    if (cleanDoc === undefined || cleanDoc === null) return [];
    if (Array.isArray(cleanDoc)) return cleanDoc;
    if (typeof cleanDoc === 'string') {
        const trimmed = cleanDoc.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) return parsed;
            } catch (_) {
                const inner = trimmed.slice(1, -1).trim();
                return inner ? inner.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : [];
            }
        }
        return [trimmed];
    }
    return [];
}

function normalizeDocValue(cleanDoc) {
    if (cleanDoc === undefined || cleanDoc === null) return null;
    const cleanSingleDoc = (val) => {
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

    const docList = extractDocList(cleanDoc);
    const cleanedList = Array.from(new Set(docList.map(cleanSingleDoc).filter(Boolean)));
    return cleanedList.length > 1 ? JSON.stringify(cleanedList) : (cleanedList[0] || null);
}

function cleanId(val) {
    if (!val) return null;
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'object' && val.id && typeof val.id === 'string' && val.id.trim()) {
        return val.id.trim();
    }
    return null;
}

function parseResponseOptions(val) {
    if (!val) return [];
    if (Array.isArray(val)) {
        return val.map((opt) => {
            if (opt === null || opt === undefined) return '';
            if (typeof opt === 'object') {
                return String(opt.label || opt.value || opt.text || opt.name || JSON.stringify(opt));
            }
            return String(opt);
        }).filter(Boolean);
    }
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) return parseResponseOptions(parsed);
            } catch (_) {}
        }
        if (trimmed.includes(',')) {
            return trimmed.split(',').map((s) => s.trim()).filter(Boolean);
        }
        return trimmed ? [trimmed] : [];
    }
    return [];
}

/**
 * Generates an Assessment Request Number, e.g. ASM20261000001
 */
async function generateAssessmentNumber(tx, clientId, companyId) {
    const db = tx || prisma;
    const headerModel = assessmentRepository.getHeaderModel(db);

    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prefix = `ASM${yearMonth}`;

    const latest = await headerModel.findFirst({
        where: {
            assessmentNo: { startsWith: prefix },
        },
        orderBy: { assessmentNo: 'desc' },
        select: { assessmentNo: true },
    });

    let nextSeq = 1;
    if (latest?.assessmentNo) {
        const numPart = latest.assessmentNo.replace(prefix, '');
        const parsed = parseInt(numPart, 10);
        if (!isNaN(parsed)) {
            nextSeq = parsed + 1;
        }
    }

    return `${prefix}${String(nextSeq).padStart(5, '0')}`;
}

/**
 * Creates an Assessment Request with all parameter rows
 */
assessmentService.createAssessment = async (payload, user = {}) => {
    const clientId = user.clientId || payload.clientId || 1000;
    const companyId = user.companyId || payload.companyId || null;
    const createdBy = user.name || payload.createdBy || 'System';
    const createdById = user.id || payload.createdById || 'System';
    const createdByRole = user.role || payload.createdByRole || 'System';

    return await prisma.$transaction(async (tx) => {
        // Validate required masters exist
        if (payload.materialGroupId) {
            const matGroup = await tx.MST_GBL_GeneralCode.findFirst({
                where: { id: payload.materialGroupId, deleted: false },
                select: { id: true, codeType: true, codeValue: true },
            });
            if (!matGroup) throw AppError.notFound(`Material Group Quick Code with ID ${payload.materialGroupId} not found`);
        }

        if (payload.materialId) {
            const material = await tx.MST_OPS_Material.findFirst({
                where: { id: payload.materialId, deleted: false },
                select: { id: true, materialCode: true, materialName: true },
            });
            if (!material) throw AppError.notFound(`Material Master with ID ${payload.materialId} not found`);
        }

        if (payload.serviceId) {
            const service = await tx.MST_OPS_Service.findUnique({
                where: { id: payload.serviceId },
                select: { id: true },
            });
            if (!service) throw AppError.notFound(`Service Master with ID ${payload.serviceId} not found`);
        }

        if (payload.subServiceId) {
            const subService = await tx.MST_OPS_Sub_Service.findUnique({
                where: { id: payload.subServiceId },
                select: { id: true },
            });
            if (!subService) throw AppError.notFound(`Sub Service Master with ID ${payload.subServiceId} not found`);
        }

        if (payload.demandedBy) {
            const shipper = await tx.MST_GBL_Shipper.findUnique({
                where: { id: payload.demandedBy },
                select: { id: true },
            });
            if (!shipper) throw AppError.notFound(`Demanded By Shipper with ID ${payload.demandedBy} not found`);
        }

        if (payload.assesmentOf) {
            const shipper = await tx.MST_GBL_Shipper.findUnique({
                where: { id: payload.assesmentOf },
                select: { id: true },
            });
            if (!shipper) throw AppError.notFound(`Assessment Of Shipper with ID ${payload.assesmentOf} not found`);
        }

        if (payload.domains) {
            const domain = await tx.MST_GBL_GeneralCode.findUnique({
                where: { id: payload.domains },
                select: { id: true },
            });
            if (!domain) throw AppError.notFound(`Domain Quick Code with ID ${payload.domains} not found`);
        }

        if (payload.geoType) {
            const geoType = await tx.MST_GBL_GeneralCode.findUnique({
                where: { id: payload.geoType },
                select: { id: true },
            });
            if (!geoType) throw AppError.notFound(`Geo Type Quick Code with ID ${payload.geoType} not found`);
        }

        if (payload.locationId) {
            const branch = await tx.MST_ADM_Branch.findUnique({
                where: { id: payload.locationId },
                select: { id: true },
            });
            if (!branch) throw AppError.notFound(`Branch with ID ${payload.locationId} not found`);
        }

        if (payload.auditorId) {
            const auditor = await tx.MST_ADM_User.findUnique({
                where: { id: payload.auditorId },
                select: { id: true },
            });
            if (!auditor) throw AppError.notFound(`Auditor User with ID ${payload.auditorId} not found`);
        }

        // Generate Assessment Request Number
        const assessmentNo = await generateAssessmentNumber(tx, clientId, companyId);

        const headerData = {
            assessmentNo,
            materialGroupId: payload.materialGroupId || null,
            materialId: payload.materialId || null,
            geoName: payload.geoName || null,
            serviceId: payload.serviceId,
            subServiceId: payload.subServiceId || null,
            toBeCompletedBy: payload.toBeCompletedBy ? new Date(payload.toBeCompletedBy) : null,
            demandedById: payload.demandedBy,
            assesmentOfId: payload.assesmentOf,
            domainId: payload.domains,
            geoTypeId: payload.geoType || null,
            locationId: payload.locationId || null,
            auditorId: payload.auditorId || null,
            status: payload.auditorId ? 'Assigned' : 'Pending',
            remarks: payload.remarks || null,
            companyId,
            clientId: Number(clientId),
            createdBy,
            createdById,
            createdByRole,
        };

        let rawParameters = Array.isArray(payload.parameter) ? payload.parameter : [];

        // If parameter array was not provided or empty, auto-populate matching parameters from MST_ADM_MainParameter
        if (rawParameters.length === 0 && payload.serviceId && payload.domains) {
            const domainId = cleanId(payload.domains);
            const serviceId = cleanId(payload.serviceId);
            const subServiceId = cleanId(payload.subServiceId);

            const matchingMainParams = await tx.MST_ADM_MainParameter.findMany({
                where: {
                    deleted: false,
                    serviceId,
                    domainId,
                    ...(subServiceId ? { OR: [{ subServiceId }, { subServiceId: null }] } : {}),
                },
                orderBy: { parameterCode: 'asc' },
            });
            rawParameters = matchingMainParams;
        }

        const parameterRows = rawParameters.map((item) => ({
            parameterId: cleanId(item.parameterId) || cleanId(item.id),
            parameterCode: item.parameterCode || null,
            mainParameterId: cleanId(item.mainParameterId),
            subParameter: item.subParameter || null,
            weightage: item.weightage !== undefined && item.weightage !== null ? Number(item.weightage) : 0,
            parameterTypeId: cleanId(item.parameterTypeId),
            parameterAssessment: item.parameterAssessment || null,
            lastDateAmendment: item.lastDateAmendment ? new Date(item.lastDateAmendment) : null,
            hintForParameter: item.hintForParameter || null,
            domainId: cleanId(item.domainId) || cleanId(payload.domains),
            countryId: cleanId(item.countryId),
            stateId: cleanId(item.stateId),
            mandatory: Boolean(item.mandatory),
            apiSourceId: cleanId(item.apiSourceId),
            apiUrl: item.apiUrl || null,
            responseTypeId: cleanId(item.responseTypeId),
            responseOptions: parseResponseOptions(item.responseOptions),
            serviceId: cleanId(item.serviceId) || cleanId(payload.serviceId),
            subServiceId: cleanId(item.subServiceId) || cleanId(payload.subServiceId),
            auditTaskApplicable: Boolean(item.auditTaskApplicable),
            dataAnalysisApplicable: Boolean(item.dataAnalysisApplicable),
            complianceAmendments: Boolean(item.complianceAmendments),
            sourceId: cleanId(item.sourceId),
            overallGroupingValueId: cleanId(item.overallGroupingValueId),
            transport: Boolean(item.transport),
            warehouse: Boolean(item.warehouse),
            accessDataFromApi: Boolean(item.accessDataFromApi),
            questions: item.questions || null,
            standardMandatory: Boolean(item.standardMandatory),
            specialCommodityValueId: cleanId(item.specialCommodityValueId),
            productCategoryId: cleanId(item.productCategoryId),
            status: 'Pending', // As specified: status of all rows will be pending
            rating: null,
            remarks: null,
            document: normalizeDocValue(item.documents !== undefined ? item.documents : item.document),
            companyId,
            clientId: Number(clientId),
            createdBy,
            createdById,
            createdByRole,
        }));

        return await assessmentRepository.createAssessment(tx, headerData, parameterRows);
    });
};

/**
 * Assigns one or more auditors to an assessment request with remarks
 */
assessmentService.assignAuditor = async (assessmentId, payload, user = {}) => {
    if (!assessmentId) throw AppError.badRequest('Assessment ID is required');
    const { auditorIds, remarks } = payload;
    if (!Array.isArray(auditorIds) || auditorIds.length === 0) {
        throw AppError.badRequest('auditorIds must be a non-empty array of auditor user IDs');
    }

    return await prisma.$transaction(async (tx) => {
        const header = await assessmentRepository.findHeaderById(tx, assessmentId);
        if (!header) throw AppError.notFound(`Assessment with ID ${assessmentId} not found`);

        const role = String(user.role || '').trim().toLowerCase();
        const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true;
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
        if (!isSuperAdmin && !isClient1000Or1001) {
            if (user.clientId && header.clientId && Number(header.clientId) !== Number(user.clientId)) {
                throw AppError.forbidden('Unauthorized access to assign auditor for this assessment');
            }
        }

        const auditors = await tx.MST_ADM_User.findMany({
            where: { id: { in: auditorIds }, deleted: false },
            select: { id: true, name: true, email: true, mobile: true, role: true, isActive: true },
        });

        if (auditors.length !== auditorIds.length) {
            const foundIds = new Set(auditors.map((a) => a.id));
            const missingIds = auditorIds.filter((id) => !foundIds.has(id));
            throw AppError.notFound(`Auditor User(s) not found for ID(s): ${missingIds.join(', ')}`);
        }

        const inactiveAuditors = auditors.filter((a) => a.isActive === false);
        if (inactiveAuditors.length > 0) {
            const inactiveNames = inactiveAuditors.map((a) => `${a.name} (${a.id})`).join(', ');
            throw AppError.badRequest(`Cannot assign inactive auditor(s): ${inactiveNames}`);
        }

        const newStatus = header.status === 'Completed' ? header.status : 'Assigned';
        return await assessmentRepository.assignAuditor(tx, assessmentId, { auditorIds, remarks, auditors }, newStatus, {
            updateBy: user.name || 'System',
            userId: user.id || null,
            role: user.role || null,
            clientId: user.clientId || 1000,
            companyId: user.companyId || null,
        });
    });
};

/**
 * Auditor rates assessment parameters, provides answers and optionally attaches documents
 */
assessmentService.auditParameters = async (assessmentId, payload, user = {}) => {
    if (!assessmentId) throw AppError.badRequest('Assessment ID is required');
    const parameterUpdates = Array.isArray(payload) ? payload : (payload?.parameters || []);
    if (!Array.isArray(parameterUpdates) || parameterUpdates.length === 0) {
        throw AppError.badRequest('Parameter audit array is required');
    }

    return await prisma.$transaction(async (tx) => {
        const header = await assessmentRepository.findHeaderById(tx, assessmentId);
        if (!header) throw AppError.notFound(`Assessment with ID ${assessmentId} not found`);

        const role = String(user.role || '').trim().toLowerCase();
        const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true;
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
        const isAdmin = isSuperAdmin || isClient1000Or1001 || role.includes('admin') || user.isAdmin === true;

        if (!isSuperAdmin && !isClient1000Or1001) {
            if (user.clientId && header.clientId && Number(header.clientId) !== Number(user.clientId)) {
                throw AppError.forbidden('Unauthorized access to this assessment');
            }
        }

        if (!isAdmin && user.id) {
            const isCreator = header.createdById === user.id;
            const isDirectAuditor = header.auditorId === user.id;
            const isMappedAuditor = Array.isArray(header.auditors) && header.auditors.some(a => a.auditorId === user.id);
            if (!isCreator && !isDirectAuditor && !isMappedAuditor) {
                throw AppError.forbidden('Unauthorized: You are not assigned to audit this assessment');
            }
        }

        const existingParams = await assessmentRepository.findParametersByAssessmentId(tx, assessmentId);
        const existingParamMap = new Map(existingParams.map(p => [p.id, p]));

        for (const item of parameterUpdates) {
            const existing = existingParamMap.get(item.id);
            if (!existing) {
                throw AppError.badRequest(`Parameter ${item.id} does not belong to Assessment ${assessmentId}`);
            }

            const isEvaluated = (item.rating !== null && item.rating !== undefined) ||
                (item.answer !== null && item.answer !== undefined && item.answer !== '') ||
                (item.document !== null && item.document !== undefined && item.document !== '');

            let cleanDoc = undefined;
            if (item.documents !== undefined || item.document !== undefined) {
                cleanDoc = normalizeDocValue(item.documents !== undefined ? item.documents : item.document);
            }

            const remarksVal = item.remarks !== undefined
                ? item.remarks
                : (item.ratingRemarks !== undefined ? item.ratingRemarks : (item.answer !== undefined ? item.answer : undefined));

            const updateData = {
                ...(item.rating !== undefined ? { rating: item.rating === null ? null : Number(item.rating) } : {}),
                ...(item.selfRating !== undefined ? { selfRating: item.selfRating === null ? null : Number(item.selfRating) } : {}),
                ...(item.selfRemarks !== undefined ? { selfRemarks: item.selfRemarks } : {}),
                ...(item.actionPlan !== undefined ? { actionPlan: item.actionPlan } : {}),
                ...(item.answer !== undefined ? { answer: item.answer } : {}),
                ...(item.document !== undefined ? { document: cleanDoc } : {}),
                ...(remarksVal !== undefined ? { remarks: remarksVal } : {}),
                status: item.status || (isEvaluated ? 'Audited' : existing.status || 'Pending'),
                updateBy: user.name || 'System',
            };

            await assessmentRepository.updateParameterAudit(tx, item.id, updateData);
        }

        // Recalculate status of header
        const allCurrentParams = await assessmentRepository.findParametersByAssessmentId(tx, assessmentId);
        const allAudited = allCurrentParams.length > 0 && allCurrentParams.every(p =>
            p.status === 'Audited' || p.rating !== null || (p.remarks !== null && p.remarks !== '')
        );
        const anyAudited = allCurrentParams.some(p =>
            p.status === 'Audited' || p.rating !== null || (p.remarks !== null && p.remarks !== '')
        );

        let newHeaderStatus = header.status;
        if (allAudited) {
            newHeaderStatus = 'Completed';
        } else if (anyAudited) {
            newHeaderStatus = 'In Progress';
        }

        if (newHeaderStatus !== header.status) {
            await assessmentRepository.updateHeader(tx, assessmentId, {
                status: newHeaderStatus,
                updateBy: user.name || 'System',
            });
        }

        return await assessmentRepository.findById(tx, assessmentId, user.baseUrl || '');
    });
};

/**
 * Updates only actionPlan on specified parameters of an assessment without changing any other fields
 */
assessmentService.updateParameterActionPlans = async (assessmentId, parameters, user = {}) => {
    if (!assessmentId) throw AppError.badRequest('assessmentId is required');
    if (!Array.isArray(parameters) || parameters.length === 0) {
        throw AppError.badRequest('parameters array is required and must not be empty');
    }

    return await prisma.$transaction(async (tx) => {
        const header = await assessmentRepository.findHeaderById(tx, assessmentId);
        if (!header) throw AppError.notFound(`Assessment with ID ${assessmentId} not found`);

        const role = String(user.role || '').trim().toLowerCase();
        const isLspAssessor = role === 'lsp assessor' || role.includes('assessor');
        const isSuperAdmin = !isLspAssessor && (role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true);
        const isClient1000Or1001 = !isLspAssessor && (user.clientId === 1000 || user.clientId === 1001);

        if (!isSuperAdmin && !isClient1000Or1001 && !isLspAssessor) {
            if (user.clientId && header.clientId && Number(header.clientId) !== Number(user.clientId)) {
                throw AppError.forbidden('Unauthorized access to this assessment');
            }
        }

        if (isLspAssessor && user.id) {
            const isDirectAuditor = header.auditorId === user.id;
            const isMappedAuditor = Array.isArray(header.auditors) && header.auditors.some(a => a.auditorId === user.id);
            if (!isDirectAuditor && !isMappedAuditor) {
                throw AppError.forbidden('Unauthorized: You are not assigned to this assessment');
            }
        }

        const existingParams = await assessmentRepository.findParametersByAssessmentId(tx, assessmentId);
        const existingParamIds = new Set(existingParams.map(p => p.id));

        for (const item of parameters) {
            if (!existingParamIds.has(item.id)) {
                throw AppError.badRequest(`Parameter ${item.id} does not belong to Assessment ${assessmentId}`);
            }

            await assessmentRepository.updateParameterActionPlan(
                tx,
                item.id,
                item.actionPlan,
                user.name || 'System'
            );
        }

        const updatedAssessment = await assessmentRepository.findById(tx, assessmentId, user.baseUrl || '');
        return {
            message: 'Action plan updated successfully',
            data: updatedAssessment,
        };
    });
};

/**
 * Fetch full assessment details by ID
 */
assessmentService.getAssessmentById = async (id, baseUrl = '', user = null) => {
    if (!id) throw AppError.badRequest('Assessment ID is required');
    const assessment = await assessmentRepository.findById(prisma, id, baseUrl);
    if (!assessment) throw AppError.notFound(`Assessment with ID ${id} not found`);

    if (user) {
        const role = String(user.role || user.defaultRoleName || '').trim().toLowerCase();
        const isLspAssessor = role === 'lsp assessor' || role.includes('assessor');
        const isSuperAdmin = !isLspAssessor && (role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true);
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
        const isAdmin = !isLspAssessor && (isSuperAdmin || isClient1000Or1001 || role.includes('admin') || user.isAdmin === true);

        if (!isSuperAdmin && !isClient1000Or1001 && !isLspAssessor) {
            if (user.clientId && assessment.clientId && Number(assessment.clientId) !== Number(user.clientId)) {
                throw AppError.notFound(`Assessment with ID ${id} not found`);
            }
        }

        if (isLspAssessor && user.id) {
            const isMappedAuditor = Array.isArray(assessment.auditors) && assessment.auditors.some(a => a.id === user.id || a.auditorId === user.id);
            const isMappedAuditorId = Array.isArray(assessment.auditorIds) && assessment.auditorIds.includes(user.id);
            if (!isMappedAuditor && !isMappedAuditorId) {
                throw AppError.notFound(`Assessment with ID ${id} not found`);
            }
        } else if (!isAdmin && user.id) {
            const isCreator = assessment.createdById === user.id;
            const isDirectAuditor = assessment.auditorId === user.id;
            const isMappedAuditor = Array.isArray(assessment.auditorIds) && assessment.auditorIds.includes(user.id);
            const isAuditorObject = Array.isArray(assessment.auditors) && assessment.auditors.some(a => a.id === user.id || a.auditorId === user.id);

            if (!isCreator && !isDirectAuditor && !isMappedAuditor && !isAuditorObject) {
                throw AppError.notFound(`Assessment with ID ${id} not found`);
            }
        }
    }

    return assessment;
};

/**
 * Fetch unique clients whose assessments are assigned to the logged-in auditor
 */
assessmentService.getAssignedClients = async (user = {}) => {
    if (!user?.id) {
        throw AppError.unauthorized('User authentication is required');
    }

    return await assessmentRepository.findAssignedClientsByAuditor(prisma, user.id);
};

/**
 * Search assessments
 */
assessmentService.searchAssessments = async (body = {}, user = {}) => {
    const where = {};
    const role = String(user.role || user.defaultRoleName || '').trim().toLowerCase();
    const isLspAssessor = role === 'lsp assessor' || role.includes('assessor');
    const isSuperAdmin = !isLspAssessor && (role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true);
    const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
    const isAdmin = !isLspAssessor && (isSuperAdmin || isClient1000Or1001 || role.includes('admin') || user.isAdmin === true);

    if (isLspAssessor) {
        if (body.clientId) where.clientId = Number(body.clientId);
        if (body.companyId) where.companyId = body.companyId;
    } else if (!isSuperAdmin && !isClient1000Or1001) {
        where.clientId = user.clientId || 1000;
        if (user.companyId) where.companyId = user.companyId;
    } else {
        if (body.clientId) where.clientId = Number(body.clientId);
        if (body.companyId) where.companyId = body.companyId;
    }

    if (isLspAssessor && user.id) {
        where.auditors = { some: { auditorId: user.id } };
    } else if (!isAdmin && user.id) {
        where.OR = [
            { createdById: user.id },
            { auditorId: user.id },
            { auditors: { some: { auditorId: user.id } } },
        ];
    }

    if (body.status) {
        where.status = body.status;
    }

    if (body.auditorId) {
        where.auditorId = body.auditorId;
    }

    if (body.locationId) {
        where.locationId = body.locationId;
    }

    if (body.serviceId) {
        where.serviceId = body.serviceId;
    }

    if (body.demandedBy) {
        where.demandedById = body.demandedBy;
    }

    if (body.assesmentOf) {
        where.assesmentOfId = body.assesmentOf;
    }

    if (body.geoType || body.geoTypeId) {
        where.geoTypeId = body.geoType || body.geoTypeId;
    }

    if (body.materialGroupId) {
        where.materialGroupId = body.materialGroupId;
    }

    if (body.materialId) {
        where.materialId = body.materialId;
    }

    if (body.geoName) {
        where.geoName = { contains: body.geoName, mode: 'insensitive' };
    }

    if (body.assessmentNo) {
        where.assessmentNo = { contains: body.assessmentNo, mode: 'insensitive' };
    }

    if (body.search) {
        where.OR = [
            { assessmentNo: { contains: body.search, mode: 'insensitive' } },
            { remarks: { contains: body.search, mode: 'insensitive' } },
        ];
    }

    if (body.startDate || body.endDate) {
        where.createdAt = {};
        if (body.startDate) where.createdAt.gte = new Date(body.startDate);
        if (body.endDate) where.createdAt.lte = new Date(body.endDate);
    }

    return await assessmentRepository.searchAssessments(prisma, {
        where,
        page: body.page,
        limit: body.limit,
        sortField: body.sortField || 'createdAt',
        sortOrder: body.sortOrder || 'desc',
    });
};

/**
 * Updates assessment header
 */
assessmentService.updateAssessment = async (id, payload, user = {}) => {
    if (!id) throw AppError.badRequest('Assessment ID is required');

    return await prisma.$transaction(async (tx) => {
        const header = await assessmentRepository.findHeaderById(tx, id);
        if (!header) throw AppError.notFound(`Assessment with ID ${id} not found`);

        const role = String(user.role || '').trim().toLowerCase();
        const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true;
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;

        if (!isSuperAdmin && !isClient1000Or1001) {
            if (user.clientId && header.clientId && Number(header.clientId) !== Number(user.clientId)) {
                throw AppError.forbidden('Unauthorized access to update this assessment');
            }
        }

        if (payload.materialGroupId) {
            const matGroup = await tx.MST_GBL_GeneralCode.findFirst({
                where: { id: payload.materialGroupId, deleted: false },
                select: { id: true, codeType: true, codeValue: true },
            });
            if (!matGroup) throw AppError.notFound(`Material Group Quick Code with ID ${payload.materialGroupId} not found`);
        }

        if (payload.materialId) {
            const material = await tx.MST_OPS_Material.findFirst({
                where: { id: payload.materialId, deleted: false },
                select: { id: true, materialCode: true, materialName: true },
            });
            if (!material) throw AppError.notFound(`Material Master with ID ${payload.materialId} not found`);
        }

        if (payload.serviceId) {
            const service = await tx.MST_OPS_Service.findUnique({
                where: { id: payload.serviceId },
                select: { id: true },
            });
            if (!service) throw AppError.notFound(`Service Master with ID ${payload.serviceId} not found`);
        }

        if (payload.subServiceId) {
            const subService = await tx.MST_OPS_Sub_Service.findUnique({
                where: { id: payload.subServiceId },
                select: { id: true },
            });
            if (!subService) throw AppError.notFound(`Sub Service Master with ID ${payload.subServiceId} not found`);
        }

        if (payload.demandedBy) {
            const shipper = await tx.MST_GBL_Shipper.findUnique({
                where: { id: payload.demandedBy },
                select: { id: true },
            });
            if (!shipper) throw AppError.notFound(`Demanded By Shipper with ID ${payload.demandedBy} not found`);
        }

        if (payload.assesmentOf) {
            const shipper = await tx.MST_GBL_Shipper.findUnique({
                where: { id: payload.assesmentOf },
                select: { id: true },
            });
            if (!shipper) throw AppError.notFound(`Assessment Of Shipper with ID ${payload.assesmentOf} not found`);
        }

        if (payload.domains) {
            const domain = await tx.MST_GBL_GeneralCode.findUnique({
                where: { id: payload.domains },
                select: { id: true },
            });
            if (!domain) throw AppError.notFound(`Domain General Code with ID ${payload.domains} not found`);
        }

        if (payload.geoType) {
            const geoType = await tx.MST_GBL_GeneralCode.findUnique({
                where: { id: payload.geoType },
                select: { id: true },
            });
            if (!geoType) throw AppError.notFound(`Geo Type Quick Code with ID ${payload.geoType} not found`);
        }

        if (payload.locationId) {
            const branch = await tx.MST_ADM_Branch.findUnique({
                where: { id: payload.locationId },
                select: { id: true },
            });
            if (!branch) throw AppError.notFound(`Location Branch with ID ${payload.locationId} not found`);
        }

        const updateData = {
            ...(payload.materialGroupId !== undefined ? { materialGroupId: payload.materialGroupId } : {}),
            ...(payload.materialId !== undefined ? { materialId: payload.materialId } : {}),
            ...(payload.geoName !== undefined ? { geoName: payload.geoName } : {}),
            ...(payload.serviceId !== undefined ? { serviceId: payload.serviceId } : {}),
            ...(payload.subServiceId !== undefined ? { subServiceId: payload.subServiceId } : {}),
            ...(payload.demandedBy !== undefined ? { demandedById: payload.demandedBy } : {}),
            ...(payload.assesmentOf !== undefined ? { assesmentOfId: payload.assesmentOf } : {}),
            ...(payload.domains !== undefined ? { domainId: payload.domains } : {}),
            ...(payload.geoType !== undefined ? { geoTypeId: payload.geoType } : {}),
            ...(payload.locationId !== undefined ? { locationId: payload.locationId } : {}),
            ...(payload.auditorId !== undefined ? { auditorId: payload.auditorId } : {}),
            ...(payload.toBeCompletedBy ? { toBeCompletedBy: new Date(payload.toBeCompletedBy) } : {}),
            ...(payload.remarks !== undefined ? { remarks: payload.remarks } : {}),
            ...(payload.status ? { status: payload.status } : {}),
            updateBy: user.name || 'System',
        };

        await assessmentRepository.updateHeader(tx, id, updateData);

        // Update / create parameters if provided
        let incomingParameters = null;
        if (Array.isArray(payload.parameter)) {
            incomingParameters = payload.parameter;
        } else if (Array.isArray(payload.parameters)) {
            incomingParameters = payload.parameters;
        } else if (payload.parameter && typeof payload.parameter === 'object') {
            incomingParameters = [payload.parameter];
        } else if (payload.parameters && typeof payload.parameters === 'object') {
            incomingParameters = [payload.parameters];
        }

        if (incomingParameters !== null) {
            const parameterModel = assessmentRepository.getParameterModel(tx);
            const existingParams = await parameterModel.findMany({
                where: { assessmentId: id, deleted: false },
            });

            const usedParamIds = new Set();

            for (const item of incomingParameters) {
                if (!item || typeof item !== 'object') continue;

                const itemId = cleanId(item.id);
                const itemParamId = cleanId(item.parameterId);
                const itemCode = item.parameterCode ? String(item.parameterCode).trim().toLowerCase() : null;

                let matchedParam = null;
                if (itemId) {
                    matchedParam = existingParams.find(ep => !usedParamIds.has(ep.id) && ep.id === itemId);
                    if (!matchedParam) {
                        matchedParam = existingParams.find(ep => !usedParamIds.has(ep.id) && ep.parameterId === itemId);
                    }
                }
                if (!matchedParam && itemParamId) {
                    matchedParam = existingParams.find(ep => !usedParamIds.has(ep.id) && (ep.parameterId === itemParamId || ep.id === itemParamId));
                }
                if (!matchedParam && itemCode) {
                    matchedParam = existingParams.find(ep => !usedParamIds.has(ep.id) && ep.parameterCode && ep.parameterCode.trim().toLowerCase() === itemCode);
                }

                if (matchedParam) {
                    usedParamIds.add(matchedParam.id);
                }

                const paramData = {
                    parameterCode: item.parameterCode !== undefined ? (item.parameterCode ? String(item.parameterCode).trim() : null) : (matchedParam?.parameterCode || null),
                    mainParameterId: cleanId(item.mainParameterId || item.mainParameter) !== undefined ? cleanId(item.mainParameterId || item.mainParameter) : (matchedParam?.mainParameterId || null),
                    subParameter: item.subParameter !== undefined ? (item.subParameter ? String(item.subParameter).trim() : null) : (matchedParam?.subParameter || null),
                    weightage: item.weightage !== undefined && item.weightage !== null && item.weightage !== '' ? Number(item.weightage) : (matchedParam?.weightage ?? 0),
                    parameterTypeId: cleanId(item.parameterTypeId || item.parameterType) !== undefined ? cleanId(item.parameterTypeId || item.parameterType) : (matchedParam?.parameterTypeId || null),
                    parameterAssessment: item.parameterAssessment !== undefined ? (item.parameterAssessment ? String(item.parameterAssessment) : null) : (matchedParam?.parameterAssessment || null),
                    lastDateAmendment: item.lastDateAmendment !== undefined ? (item.lastDateAmendment && !isNaN(new Date(item.lastDateAmendment).getTime()) ? new Date(item.lastDateAmendment) : null) : (matchedParam?.lastDateAmendment || null),
                    hintForParameter: item.hintForParameter !== undefined ? (item.hintForParameter ? String(item.hintForParameter) : null) : (matchedParam?.hintForParameter || null),
                    domainId: cleanId(item.domainId || item.domain) !== undefined ? cleanId(item.domainId || item.domain) : (matchedParam?.domainId || cleanId(payload.domains) || null),
                    countryId: cleanId(item.countryId || item.country) !== undefined ? cleanId(item.countryId || item.country) : (matchedParam?.countryId || null),
                    stateId: cleanId(item.stateId || item.state) !== undefined ? cleanId(item.stateId || item.state) : (matchedParam?.stateId || null),
                    mandatory: item.mandatory !== undefined ? Boolean(item.mandatory) : (matchedParam?.mandatory ?? false),
                    apiSourceId: cleanId(item.apiSourceId || item.apiSource) !== undefined ? cleanId(item.apiSourceId || item.apiSource) : (matchedParam?.apiSourceId || null),
                    apiUrl: item.apiUrl !== undefined ? (item.apiUrl ? String(item.apiUrl).trim() : null) : (matchedParam?.apiUrl || null),
                    responseTypeId: cleanId(item.responseTypeId || item.responseType) !== undefined ? cleanId(item.responseTypeId || item.responseType) : (matchedParam?.responseTypeId || null),
                    responseOptions: item.responseOptions !== undefined ? parseResponseOptions(item.responseOptions) : (matchedParam?.responseOptions || []),
                    serviceId: cleanId(item.serviceId || item.service) !== undefined ? cleanId(item.serviceId || item.service) : (matchedParam?.serviceId || cleanId(payload.serviceId) || null),
                    subServiceId: cleanId(item.subServiceId || item.subService) !== undefined ? cleanId(item.subServiceId || item.subService) : (matchedParam?.subServiceId || cleanId(payload.subServiceId) || null),
                    auditTaskApplicable: item.auditTaskApplicable !== undefined ? Boolean(item.auditTaskApplicable) : (matchedParam?.auditTaskApplicable ?? false),
                    dataAnalysisApplicable: item.dataAnalysisApplicable !== undefined ? Boolean(item.dataAnalysisApplicable) : (matchedParam?.dataAnalysisApplicable ?? false),
                    complianceAmendments: item.complianceAmendments !== undefined ? Boolean(item.complianceAmendments) : (matchedParam?.complianceAmendments ?? false),
                    sourceId: cleanId(item.sourceId || item.source) !== undefined ? cleanId(item.sourceId || item.source) : (matchedParam?.sourceId || null),
                    overallGroupingValueId: cleanId(item.overallGroupingValueId || item.overallGroupingValue) !== undefined ? cleanId(item.overallGroupingValueId || item.overallGroupingValue) : (matchedParam?.overallGroupingValueId || null),
                    transport: item.transport !== undefined ? Boolean(item.transport) : (matchedParam?.transport ?? false),
                    warehouse: item.warehouse !== undefined ? Boolean(item.warehouse) : (matchedParam?.warehouse ?? false),
                    accessDataFromApi: item.accessDataFromApi !== undefined ? Boolean(item.accessDataFromApi) : (matchedParam?.accessDataFromApi ?? false),
                    questions: item.questions !== undefined ? (item.questions ? String(item.questions) : null) : (matchedParam?.questions || null),
                    standardMandatory: item.standardMandatory !== undefined ? Boolean(item.standardMandatory) : (matchedParam?.standardMandatory ?? false),
                    specialCommodityValueId: cleanId(item.specialCommodityValueId || item.specialCommodityValue) !== undefined ? cleanId(item.specialCommodityValueId || item.specialCommodityValue) : (matchedParam?.specialCommodityValueId || null),
                    productCategoryId: cleanId(item.productCategoryId || item.productCategory) !== undefined ? cleanId(item.productCategoryId || item.productCategory) : (matchedParam?.productCategoryId || null),
                    ...(item.clientId !== undefined && item.clientId !== null ? { clientId: Number(item.clientId) } : {}),
                    ...(item.companyId !== undefined ? { companyId: cleanId(item.companyId) } : {}),
                    ...(item.status !== undefined ? { status: String(item.status) } : {}),
                    ...(item.rating !== undefined ? { rating: item.rating !== null && item.rating !== '' ? Number(item.rating) : null } : {}),
                    ...(item.remarks !== undefined ? { remarks: item.remarks ? String(item.remarks) : null } : {}),
                    ...(item.answer !== undefined ? { answer: item.answer ? String(item.answer) : null } : {}),
                    ...(item.document !== undefined || item.documents !== undefined ? { document: normalizeDocValue(item.documents !== undefined ? item.documents : item.document) } : {}),
                    updateBy: user.name || 'System',
                    updateAt: new Date(),
                };

                if (matchedParam) {
                    const resolvedParamId = cleanId(item.parameterId) || (itemId && itemId !== matchedParam.id ? itemId : matchedParam.parameterId);
                    await parameterModel.update({
                        where: { id: matchedParam.id },
                        data: {
                            ...paramData,
                            parameterId: resolvedParamId || null,
                        },
                    });
                } else {
                    const resolvedParamId = cleanId(item.parameterId) || itemId || null;
                    await parameterModel.create({
                        data: {
                            ...paramData,
                            assessmentId: id,
                            parameterId: resolvedParamId,
                            companyId: header.companyId || null,
                            clientId: header.clientId || Number(user.clientId) || 1000,
                            status: item.status || 'Pending',
                            createdBy: user.name || 'System',
                            createdById: user.id || null,
                            createdByRole: user.role || null,
                        },
                    });
                }
            }

            // Soft-delete parameters that were removed from the incoming array
            const removedParamIds = existingParams
                .filter((ep) => !usedParamIds.has(ep.id))
                .map((ep) => ep.id);

            if (removedParamIds.length > 0) {
                await parameterModel.updateMany({
                    where: { id: { in: removedParamIds } },
                    data: {
                        deleted: true,
                        deletedAt: new Date(),
                        deletedBy: user.name || 'System',
                    },
                });
            }
        }

        return await assessmentRepository.findById(tx, id, user.baseUrl || '');
    });
};

/**
 * Soft deletes assessment request(s)
 */
assessmentService.deleteAssessment = async (ids, user = {}) => {
    const idList = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (idList.length === 0) throw AppError.badRequest('Assessment ID(s) required');

    return await prisma.$transaction(async (tx) => {
        const headerModel = assessmentRepository.getHeaderModel(tx);
        const headers = await headerModel.findMany({
            where: { id: { in: idList }, deleted: false },
            select: { id: true, clientId: true },
        });

        if (headers.length === 0) throw AppError.notFound('Assessment(s) not found');

        const role = String(user.role || '').trim().toLowerCase();
        const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true;
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;

        if (!isSuperAdmin && !isClient1000Or1001) {
            const unauthorized = headers.find(h => h.clientId && Number(h.clientId) !== Number(user.clientId));
            if (unauthorized) {
                throw AppError.forbidden('Unauthorized access to delete one or more assessments');
            }
        }

        const validIds = headers.map(h => h.id);
        await assessmentRepository.softDeleteAssessment(tx, validIds, {
            deletedBy: user.name || 'System',
        });

        return {
            message: validIds.length > 1
                ? 'Assessments deleted successfully'
                : 'Assessment deleted successfully',
            ids: validIds,
            id: validIds[0],
        };
    });
};

function formatDashboardDateTime(dateInput) {
    if (!dateInput) return null;
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

function roundMetric(value, decimals = 1) {
    if (!Number.isFinite(value)) return 0;
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor) / factor;
}

function normalizeDashboardStatus(status) {
    const raw = String(status || '').trim();
    const lower = raw.toLowerCase();
    if (!lower || lower === 'pending') return 'Pending';
    if (lower === 'in progress' || lower === 'in-progress' || lower === 'inprogress') return 'In Progress';
    if (lower === 'completed') return 'Completed';
    return raw;
}

function parseDashboardDateBound(value, isEndOfDay) {
    if (!value) return null;
    const str = String(value).trim();
    const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(str);
    const parsed = isDateOnly
        ? new Date(`${str}T${isEndOfDay ? '23:59:59.999' : '00:00:00.000'}+05:30`)
        : new Date(str);
    if (Number.isNaN(parsed.getTime())) {
        throw AppError.badRequest(`Invalid date filter: ${str}`);
    }
    return parsed;
}

function calculateAssessmentCompletionPercent(parameters, normalizedStatus) {
    if (!Array.isArray(parameters) || parameters.length === 0) {
        return normalizedStatus === 'Completed' ? 100 : 0;
    }
    let completedParams = 0;
    for (const param of parameters) {
        const pStatus = String(param.status || '').trim().toLowerCase();
        const isRated = param.rating !== null && param.rating !== undefined;
        if (isRated || pStatus === 'audited' || pStatus === 'completed') {
            completedParams += 1;
        }
    }
    return Math.round((completedParams / parameters.length) * 100);
}

async function resolveDashboardLspAssessor(user = {}, headerRole = '') {
    const userRoleStr = String(user.role || user.defaultRoleName || '').trim().toLowerCase();
    const headerRoleStr = String(headerRole || '').trim();
    const headerLower = headerRoleStr.toLowerCase();

    if (
        userRoleStr === 'lsp assessor' ||
        userRoleStr.includes('assessor') ||
        headerLower === 'lsp assessor' ||
        headerLower.includes('assessor')
    ) {
        return true;
    }

    if (/^[0-9a-fA-F-]{36}$/.test(headerRoleStr)) {
        try {
            const roleDoc = await assessmentRepository.findRoleById(prisma, headerRoleStr);
            const resolved = String(roleDoc?.roleName || '').trim().toLowerCase();
            return resolved === 'lsp assessor' || resolved.includes('assessor');
        } catch (_) {
            return false;
        }
    }

    return false;
}

function buildDashboardWhere(body = {}, user = {}, isLspAssessor = false) {
    const where = {};
    const andClauses = [];
    const role = String(user.role || user.defaultRoleName || '').trim().toLowerCase();
    const isSuperAdmin = !isLspAssessor && (role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true);
    const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
    const isAdmin = !isLspAssessor && (isSuperAdmin || isClient1000Or1001 || role.includes('admin') || user.isAdmin === true);

    if (isLspAssessor || isSuperAdmin || isClient1000Or1001) {
        if (body.clientId !== undefined && body.clientId !== null && body.clientId !== '') {
            where.clientId = Number(body.clientId);
        }
        if (body.companyId) {
            where.companyId = body.companyId;
        }
    } else {
        where.clientId = user.clientId || 1000;
        if (body.companyId || user.companyId) {
            where.companyId = body.companyId || user.companyId;
        }
    }

    if (isLspAssessor && user.id) {
        andClauses.push({
            auditors: { some: { auditorId: user.id, deleted: false } },
        });
    } else if (!isAdmin && user.id) {
        andClauses.push({
            OR: [
                { createdById: user.id },
                { auditorId: user.id },
                { auditors: { some: { auditorId: user.id, deleted: false } } },
            ],
        });
    }

    if (body.serviceId) where.serviceId = body.serviceId;
    if (body.domainId) where.domainId = body.domainId;
    if (body.status) where.status = body.status;

    if (body.auditorId) {
        andClauses.push({
            OR: [
                { auditorId: body.auditorId },
                { auditors: { some: { auditorId: body.auditorId, deleted: false } } },
            ],
        });
    }

    const fromBound = parseDashboardDateBound(body.fromDate, false);
    const toBound = parseDashboardDateBound(body.toDate, true);
    if (fromBound || toBound) {
        where.createdAt = {};
        if (fromBound) where.createdAt.gte = fromBound;
        if (toBound) where.createdAt.lte = toBound;
    }

    if (andClauses.length > 0) {
        where.AND = andClauses;
    }

    return { where };
}

function hasAssignedAuditor(assessment) {
    return Boolean(assessment.auditorId) || (Array.isArray(assessment.auditors) && assessment.auditors.length > 0);
}

/**
 * Computes assessment dashboard analytics across all authorized assessments
 */
assessmentService.getAssessmentDashboard = async (body = {}, user = {}, headerRole = '') => {
    const isLspAssessor = await resolveDashboardLspAssessor(user, headerRole);
    const { where } = buildDashboardWhere(body, user, isLspAssessor);
    const assessments = await assessmentRepository.findDashboardAssessments(prisma, where);

    const now = new Date();
    const statusCounts = new Map([
        ['Pending', 0],
        ['In Progress', 0],
        ['Completed', 0],
    ]);
    const pendingByServiceMap = new Map();
    const shipperMap = new Map();
    const lspMap = new Map();
    const upcomingOrOverdue = [];

    let overdueCount = 0;
    let auditorAssigned = 0;
    let auditorAssignmentPending = 0;
    let totalRatingSum = 0;
    let totalRatingCount = 0;

    for (const assessment of assessments) {
        const status = normalizeDashboardStatus(assessment.status);
        statusCounts.set(status, (statusCounts.get(status) || 0) + 1);

        const params = Array.isArray(assessment.parameters) ? assessment.parameters : [];
        const completionPercent = calculateAssessmentCompletionPercent(params, status);

        const targetDate = assessment.toBeCompletedBy ? new Date(assessment.toBeCompletedBy) : null;
        const isValidTarget = targetDate && !Number.isNaN(targetDate.getTime());
        const isOverdue = status !== 'Completed' && Boolean(isValidTarget && targetDate < now);
        if (isOverdue) {
            overdueCount += 1;
        }

        if (status !== 'Completed' && isValidTarget) {
            upcomingOrOverdue.push({
                id: assessment.id,
                assessmentNo: assessment.assessmentNo,
                assesmentOf: assessment.assesmentOf?.companyName || '',
                service: assessment.service?.nameCode || assessment.service?.serviceCode || '',
                status,
                toBeCompletedBy: formatDashboardDateTime(targetDate),
                isOverdue,
                completionPercent,
                _targetMs: targetDate.getTime(),
            });
        }

        let asmRatingSum = 0;
        let asmRatingCount = 0;
        for (const param of params) {
            if (param.rating !== null && param.rating !== undefined) {
                const numericRating = Number(param.rating);
                if (Number.isFinite(numericRating)) {
                    asmRatingSum += numericRating;
                    asmRatingCount += 1;
                    totalRatingSum += numericRating;
                    totalRatingCount += 1;
                }
            }
        }

        if (status === 'Pending') {
            const isAssigned = hasAssignedAuditor(assessment);
            if (isAssigned) {
                auditorAssigned += 1;
            } else {
                auditorAssignmentPending += 1;
            }

            const serviceId = assessment.service?.id || assessment.serviceId || null;
            const serviceName = assessment.service?.nameCode || assessment.service?.serviceCode || 'Unassigned';
            const subServiceId = assessment.subService?.id || assessment.subServiceId || null;
            const subServiceName = assessment.subService?.name || 'Unassigned';
            const groupKey = `${serviceId || ''}::${subServiceId || ''}`;

            if (!pendingByServiceMap.has(groupKey)) {
                pendingByServiceMap.set(groupKey, {
                    serviceId,
                    service: serviceName,
                    subServiceId,
                    subService: subServiceName,
                    noOfAssessment: 0,
                    auditorAssigned: 0,
                    auditorAssignmentPending: 0,
                });
            }
            const pendingEntry = pendingByServiceMap.get(groupKey);
            pendingEntry.noOfAssessment += 1;
            if (isAssigned) {
                pendingEntry.auditorAssigned += 1;
            } else {
                pendingEntry.auditorAssignmentPending += 1;
            }
        }

        const shipperId = assessment.demandedBy?.id || assessment.demandedById;
        if (shipperId) {
            if (!shipperMap.has(shipperId)) {
                shipperMap.set(shipperId, {
                    shipperId,
                    shipperName: assessment.demandedBy?.companyName || '',
                    noOfAssessmentRequested: 0,
                    noOfAssessmentSeen: 0,
                });
            }
            shipperMap.get(shipperId).noOfAssessmentRequested += 1;
        }

        const lspId = assessment.assesmentOf?.id || assessment.assesmentOfId;
        if (lspId) {
            if (!lspMap.has(lspId)) {
                lspMap.set(lspId, {
                    lspId,
                    lspName: assessment.assesmentOf?.companyName || '',
                    noOfAssessmentDone: 0,
                    noOfAssessmentSeenByShipper: 0,
                    ratingSum: 0,
                    ratingCount: 0,
                });
            }
            const lspEntry = lspMap.get(lspId);
            lspEntry.noOfAssessmentDone += 1;
            lspEntry.ratingSum += asmRatingSum;
            lspEntry.ratingCount += asmRatingCount;
        }
    }

    upcomingOrOverdue.sort((a, b) => a._targetMs - b._targetMs);

    return {
        message: 'Assessment dashboard fetched successfully.',
        data: {
            kpis: {
                totalAssessments: assessments.length,
                pendingRequests: statusCounts.get('Pending') || 0,
                inProgressCount: statusCounts.get('In Progress') || 0,
                completedAssessments: statusCounts.get('Completed') || 0,
                overdueCount,
                auditorAssigned,
                auditorAssignmentPending,
                totalSeenByShipper: 0,
                avgRating: totalRatingCount > 0 ? roundMetric(totalRatingSum / totalRatingCount, 1) : 0,
            },
            statusBreakdown: Array.from(statusCounts.entries()).map(([status, count]) => ({ status, count })),
            assessmentRequestsPending: Array.from(pendingByServiceMap.values())
                .sort((a, b) => (
                    b.noOfAssessment - a.noOfAssessment
                    || a.service.localeCompare(b.service)
                    || a.subService.localeCompare(b.subService)
                )),
            topShippers: Array.from(shipperMap.values())
                .sort((a, b) => b.noOfAssessmentRequested - a.noOfAssessmentRequested || a.shipperName.localeCompare(b.shipperName))
                .slice(0, 5),
            topLspAssessed: Array.from(lspMap.values())
                .sort((a, b) => b.noOfAssessmentDone - a.noOfAssessmentDone || a.lspName.localeCompare(b.lspName))
                .slice(0, 5)
                .map(lsp => ({
                    lspId: lsp.lspId,
                    lspName: lsp.lspName,
                    noOfAssessmentDone: lsp.noOfAssessmentDone,
                    noOfAssessmentSeenByShipper: lsp.noOfAssessmentSeenByShipper,
                    avgRating: lsp.ratingCount > 0 ? roundMetric(lsp.ratingSum / lsp.ratingCount, 1) : 0,
                })),
            upcomingOrOverdue: upcomingOrOverdue.map(({ _targetMs, ...item }) => item),
        },
    };
};

module.exports = assessmentService;
