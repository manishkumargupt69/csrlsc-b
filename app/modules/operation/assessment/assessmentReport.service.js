const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit-table');
const ExcelJS = require('exceljs');
const prisma = require('../../../shared/prisma/prisma');
const AppError = require('../../../shared/errors/AppError');
const assessmentRepository = require('./assessment.repository');

const ALLOWED_REPORT_SHIPPER_TYPES = ['LSP', '4PL', '3PL'];

const CORE_GROUPS = [
    {
        id: 1,
        name: 'Essential Indian Regulatory Mandates',
        category: 'Statutory - Bharat',
        defaultWeightage: 40,
        aliases: [
            'essential indian regulatory mandates',
            'indian compliance standards and mandates',
            'statutory - bharat',
            'statutory bharat',
            'indian regulatory mandates'
        ]
    },
    {
        id: 2,
        name: 'Industry-Specific User Requirements',
        category: 'Sector Mandatory',
        defaultWeightage: 25,
        aliases: [
            'industry-specific user requirements',
            'industry specific user requirements',
            'sector mandatory'
        ]
    },
    {
        id: 3,
        name: 'Global Compliance Standards and Mandates',
        category: 'Statutory - Global',
        defaultWeightage: 0,
        aliases: [
            'global compliance standards and mandates',
            'global compliance standards & mandates',
            'statutory - global',
            'statutory global'
        ]
    },
    {
        id: 4,
        name: 'Industry-Specific Preferences',
        category: 'Sector Specific Preferred',
        defaultWeightage: 20,
        aliases: [
            'industry-specific preferences',
            'industry specific preferences',
            'sector specific preferred'
        ]
    },
    {
        id: 5,
        name: 'Tailored Additional Requirements',
        category: 'Client Specific',
        defaultWeightage: 15,
        aliases: [
            'tailored additional requirements',
            'client specific',
            'additional requirements'
        ]
    }
];

const matchCoreGroup = (groupString) => {
    if (!groupString || typeof groupString !== 'string') return null;
    const lower = groupString.trim().toLowerCase();
    for (const group of CORE_GROUPS) {
        if (group.aliases.some(alias => lower.includes(alias) || alias.includes(lower))) {
            return group;
        }
    }
    return null;
};

const CSRLSC_STAR_RATING_MATRIX = [
    { slNo: 1, auditOutput: 'One Star', minScore: 50, maxScore: 60, scoreRange: '>=50% <60%', stars: '★', starCount: 1, rating: 'Startups/ Basic', support: 'Guide to move to next level' },
    { slNo: 2, auditOutput: 'Two Star', minScore: 60, maxScore: 70, scoreRange: '>= 60% <70%', stars: '★★', starCount: 2, rating: 'B+', support: 'Guide to move to next level' },
    { slNo: 3, auditOutput: 'Three Star', minScore: 70, maxScore: 80, scoreRange: '>=70% <80%', stars: '★★★', starCount: 3, rating: 'B++', support: 'Guide to move to next level' },
    { slNo: 4, auditOutput: 'Four Star', minScore: 80, maxScore: 90, scoreRange: '>=80% <90%', stars: '★★★★', starCount: 4, rating: 'A', support: 'Guide to move to next level' },
    { slNo: 5, auditOutput: 'Five Star', minScore: 90, maxScore: 95, scoreRange: '>=90% <95%', stars: '★★★★★', starCount: 5, rating: 'A+', support: 'Guide to move to next level' },
    { slNo: 6, auditOutput: 'Six Star', minScore: 95, maxScore: 100, scoreRange: '>=95% <99%', stars: '★★★★★★', starCount: 6, rating: 'A++', support: 'Guide to move to next level' },
    { slNo: 7, auditOutput: 'Seven Star', minScore: 100, maxScore: Infinity, scoreRange: '>=100%', stars: '★★★★★★★', starCount: 7, rating: '7 *', support: 'Highest Rating Possible' },
];

const evaluateCsrlscRating = (scorePercentage) => {
    if (scorePercentage === null || scorePercentage === undefined || isNaN(scorePercentage)) {
        return {
            auditOutput: 'Unrated',
            scoreRange: '-',
            stars: '',
            starCount: 0,
            rating: 'Unrated',
            support: 'Guide to move to next level',
        };
    }
    const p = Number(scorePercentage);
    if (p >= 100) {
        return CSRLSC_STAR_RATING_MATRIX[6];
    }
    for (let i = 5; i >= 0; i--) {
        if (p >= CSRLSC_STAR_RATING_MATRIX[i].minScore) {
            return CSRLSC_STAR_RATING_MATRIX[i];
        }
    }
    return {
        auditOutput: 'Below One Star',
        scoreRange: '<50%',
        stars: '',
        starCount: 0,
        rating: 'Needs Improvement',
        support: 'Guide to move to next level',
    };
};

const getRatingLabel = (score) => {
    const evalResult = evaluateCsrlscRating(score);
    return `${evalResult.auditOutput} (${evalResult.rating})`;
};

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

const formatDate = (date) => {
    if (!date) return '-';
    try {
        const d = new Date(date);
        if (isNaN(d.getTime())) return '-';
        const parts = IST_DATE_FORMATTER.formatToParts(d);
        const year = parts.find((p) => p.type === 'year')?.value;
        const month = parts.find((p) => p.type === 'month')?.value;
        const day = parts.find((p) => p.type === 'day')?.value;
        return year && month && day ? `${year}-${month}-${day}` : '-';
    } catch (_) {
        return '-';
    }
};

const formatCommaSeparated = (list) => {
    if (!Array.isArray(list) || list.length === 0) return '-';
    const unique = Array.from(new Set(list.filter(Boolean).map(s => String(s).trim()))).filter(Boolean);
    return unique.length > 0 ? unique.join(', ') : '-';
};

const computeParameterScore = (p) => {
    const weightage = (p.weightage !== null && p.weightage !== undefined && !isNaN(p.weightage)) ? Number(p.weightage) : 1;
    const rating = (p.rating !== null && p.rating !== undefined && !isNaN(p.rating)) ? Number(p.rating) : null;
    const weightFactor = weightage / 100;
    const maxScore = 10 * weightFactor;
    const score = rating !== null ? rating * weightFactor : 0;
    return { weightage, rating, score, maxScore };
};

const assessmentReportService = {};

const buildAssessmentHeaderSummary = (header) => {
    const lspName = header.assesmentOf?.companyName || header.assesmentOf?.name || header.clientName || 'N/A';
    const shipperType = header.assesmentOf?.shipperType?.codeValue || 'N/A';
    const demandedBy = header.demandedBy?.companyName || header.demandedBy?.name || 'N/A';
    const assessmentDate = formatDate(header.createdAt);
    const issuedOn = formatDate(header.toBeCompletedBy);

    const services = [header.service?.nameCode || header.service?.serviceCode];
    const subServices = [header.subService?.name || header.subService?.description];
    const domains = [header.domain?.codeValue || header.domain?.description];
    const locations = [header.location?.branchName || header.location?.nameCode || header.geoName];

    const parameters = header.parameters || [];
    let totalScore = 0;
    let totalMaxScore = 0;

    for (const p of parameters) {
        if (p.service?.nameCode || p.service?.serviceCode) {
            services.push(p.service.nameCode || p.service.serviceCode);
        }
        if (p.subService?.name || p.subService?.description) {
            subServices.push(p.subService.name || p.subService.description);
        }
        if (p.domain?.codeValue || p.domain?.description) {
            domains.push(p.domain.codeValue || p.domain.description);
        }
        const { score, maxScore } = computeParameterScore(p);
        totalScore += score;
        totalMaxScore += maxScore;
    }

    const overallScoreRounded = Number(totalScore.toFixed(2));
    const maxScoreRounded = Number(totalMaxScore.toFixed(2));
    const scorePercentage = maxScoreRounded > 0 ? Number(((overallScoreRounded / maxScoreRounded) * 100).toFixed(2)) : 0;
    const ratingInfo = evaluateCsrlscRating(scorePercentage);

    return {
        id: header.id,
        assessmentNo: header.assessmentNo,
        lspName,
        shipperType,
        demandedBy,
        assessmentDate,
        issuedOn,
        service: formatCommaSeparated(services),
        subService: formatCommaSeparated(subServices),
        domain: formatCommaSeparated(domains),
        locations: formatCommaSeparated(locations),
        overallScore: overallScoreRounded,
        maxScore: maxScoreRounded,
        scorePercentage,
        auditOutput: ratingInfo.auditOutput,
        stars: ratingInfo.stars,
        starCount: ratingInfo.starCount,
        rating: ratingInfo.rating,
        support: ratingInfo.support,
        status: header.status,
    };
};

const mapAssessmentReportDetails = (headerSummary, parameters = []) => {
    return parameters.map((p) => {
        const sName = p.service?.nameCode || p.service?.serviceCode || headerSummary.service || '';
        const subName = p.subService?.name || p.subService?.description || headerSummary.subService || '';
        const serviceSub = sName && subName ? `${sName} - ${subName}` : (sName || subName || '-');

        const domainName = p.domain?.codeValue || p.domain?.description || headerSummary.domain || '-';
        const overallGroup = p.overallGroupingValue?.codeValue || p.overallGroupingValue?.description || '-';
        const mainParam = p.mainParameter?.codeValue || p.mainParameter?.description || '-';
        const subParam = p.subParameter || '-';
        const assessorRemarks = p.remarks || p.ratingRemarks || p.answer || '';

        const { weightage: weightageVal, rating: numericRating, score: paramScore, maxScore: paramMaxScore } = computeParameterScore(p);
        let stars = '-';
        let auditOutput = '-';
        if (numericRating !== null) {
            const scorePct = numericRating <= 10 ? numericRating * 10 : numericRating;
            const evalResult = evaluateCsrlscRating(scorePct);
            stars = evalResult.stars || '-';
            auditOutput = evalResult.auditOutput;
        }

        return {
            id: p.id,
            serviceSub,
            serviceSubservice: serviceSub,
            domain: domainName,
            overallGroup,
            mainParam,
            mainParameter: mainParam,
            subParam,
            subParameter: subParam,
            numericRating,
            rating: stars !== '-' ? stars : (numericRating !== null ? `${numericRating}` : '-'),
            stars,
            auditOutput,
            weightage: p.weightage !== null && p.weightage !== undefined ? weightageVal : 0,
            score: Number(paramScore.toFixed(2)),
            maxScore: Number(paramMaxScore.toFixed(2)),
            assessorRemarks,
            status: p.status || 'Pending',
        };
    });
};

const mapGapReportDetails = (headerSummary, parameters = []) => {
    return parameters
        .filter((p) => {
            const r = p.rating;
            return r !== null && r !== undefined && !isNaN(r) && Number(r) < 6;
        })
        .map((p) => {
            const sName = p.service?.nameCode || p.service?.serviceCode || headerSummary.service || '';
            const subName = p.subService?.name || p.subService?.description || headerSummary.subService || '';
            const serviceSubservice = sName && subName ? `${sName} - ${subName}` : (sName || subName || '-');

            const domainName = p.domain?.codeValue || p.domain?.description || headerSummary.domain || '-';
            const overallGroup = p.overallGroupingValue?.codeValue || p.overallGroupingValue?.description || '-';
            const mainParam = p.mainParameter?.codeValue || p.mainParameter?.description || '-';

            return {
                id: p.id,
                serviceSubservice,
                domain: domainName,
                overallGroup,
                mainParameter: mainParam,
                subParameter: p.subParameter || '-',
                rating: Number(p.rating),
                weightage: p.weightage !== null && p.weightage !== undefined ? Number(p.weightage) : 0,
                actionPlan: p.actionPlan || '',
                remarks: p.remarks || p.answer || '',
                status: p.status || 'Audited',
            };
        });
};

/**
 * Fetch and prepare base assessment data with all relations
 */
assessmentReportService.getBaseAssessment = async (assessmentId, user = null) => {
    if (!assessmentId) throw AppError.badRequest('Assessment ID is required');

    const header = await assessmentRepository.findById(prisma, assessmentId, user?.baseUrl || '');
    if (!header) throw AppError.notFound(`Assessment with ID ${assessmentId} not found`);

    // Client multi-tenant check
    if (user) {
        const role = String(user.role || '').trim().toLowerCase();
        const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true;
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
        if (!isSuperAdmin && !isClient1000Or1001 && user.clientId && header.clientId) {
            if (Number(header.clientId) !== Number(user.clientId)) {
                throw AppError.notFound(`Assessment with ID ${assessmentId} not found`);
            }
        }
    }

    // Shipper Type validation: only LSP, 4PL, 3PL are allowed in assessment reports
    const shipperTypeCode = header.assesmentOf?.shipperType?.codeValue?.trim();
    const isAllowedShipperType = shipperTypeCode && ALLOWED_REPORT_SHIPPER_TYPES.some(
        t => t.toLowerCase() === shipperTypeCode.toLowerCase()
    );
    if (!isAllowedShipperType) {
        throw AppError.badRequest(`Assessment report is only available for shipper types: ${ALLOWED_REPORT_SHIPPER_TYPES.join(', ')}`);
    }

    return {
        header: buildAssessmentHeaderSummary(header),
        rawHeader: header,
        parameters: header.parameters || [],
    };
};

function normalizeFilterValues(val) {
    if (val === undefined || val === null || val === '') return [];
    let rawItems = [];
    if (Array.isArray(val)) {
        rawItems = val;
    } else if (typeof val === 'object') {
        if (Array.isArray(val.in)) rawItems = val.in;
        else if (val.equals !== undefined) rawItems = [val.equals];
        else if (val.contains !== undefined) rawItems = [val.contains];
    } else {
        rawItems = String(val).split(',');
    }
    return [...new Set(rawItems.map((v) => String(v ?? '').trim()).filter(Boolean))];
}

/**
 * 0. List Assessments for Report Generation (filtered by fromDate, toDate, lspId, serviceId, subServiceId, clientId, assessmentNo, filters)
 */
assessmentReportService.getLspAssessmentList = async (params = {}, user = null) => {
    const rawFilters = (params.filters && typeof params.filters === 'object' && !Array.isArray(params.filters))
        ? params.filters
        : {};
    const fromDate = params.fromDate ?? rawFilters.fromDate;
    const toDate = params.toDate ?? rawFilters.toDate;
    const lspId = params.lspId ?? rawFilters.lspId ?? rawFilters.assesmentOfId;
    const serviceId = params.serviceId ?? rawFilters.serviceId;
    const subServiceId = params.subServiceId ?? rawFilters.subServiceId;
    const domainId = params.domainId ?? rawFilters.domainId;
    const locationId = params.locationId ?? rawFilters.locationId;
    const demandedById = params.demandedById ?? rawFilters.demandedById;
    const assessmentNo = params.assessmentNo ?? rawFilters.assessmentNo;
    const status = params.status ?? rawFilters.status;
    const clientId = params.clientId ?? rawFilters.clientId;
    const {
        includeDetails = false,
        reportType = 'assessment',
        page = 1,
        limit = 50,
    } = params;

    const where = {
        deleted: false,
        assesmentOf: {
            deleted: false,
            shipperType: {
                codeValue: {
                    in: ALLOWED_REPORT_SHIPPER_TYPES,
                    mode: 'insensitive',
                },
            },
        },
    };

    const andConditions = [];

    // Multi-tenant client scoping
    const role = String(user?.role || '').trim().toLowerCase();
    const defaultRole = String(user?.defaultRoleName || '').trim().toLowerCase();
    const isLspAssessor =
        role === 'lsp assessor' ||
        role.includes('assessor') ||
        defaultRole === 'lsp assessor' ||
        defaultRole.includes('assessor') ||
        user?.isLspAssessor === true;
    const isSuperAdmin = !isLspAssessor && (role === 'super admin' || role === 'superadmin' || user?.isSuperAdmin === true);
    const isClient1000Or1001 = !isLspAssessor && (user?.clientId === 1000 || user?.clientId === 1001);

    if (isLspAssessor && user?.id) {
        andConditions.push({
            OR: [
                { auditorId: user.id },
                { auditors: { some: { auditorId: user.id, deleted: false } } },
            ],
        });
    }

    const clientIds = normalizeFilterValues(clientId).map((v) => {
        const parsedClientId = Number(v);
        if (!Number.isInteger(parsedClientId) || parsedClientId <= 0) {
            throw AppError.badRequest('clientId must be a valid positive integer');
        }
        return parsedClientId;
    });

    if (isSuperAdmin || isClient1000Or1001 || isLspAssessor) {
        if (clientIds.length === 1) {
            where.clientId = clientIds[0];
        } else if (clientIds.length > 1) {
            where.clientId = { in: clientIds };
        }
    } else if (user?.clientId) {
        if (clientIds.some((id) => id !== Number(user.clientId))) {
            throw AppError.forbidden('Unauthorized access to filter by another clientId');
        }
        where.clientId = Number(user.clientId);
    }

    const applyHeaderFilter = (field, rawValue, { caseInsensitiveContains = false, caseInsensitiveEquals = false } = {}) => {
        const values = normalizeFilterValues(rawValue);
        if (values.length === 0) return;

        if (caseInsensitiveContains) {
            andConditions.push({
                OR: values.map((val) => ({ [field]: { contains: val, mode: 'insensitive' } })),
            });
            return;
        }

        if (caseInsensitiveEquals) {
            andConditions.push({
                OR: values.map((val) => ({ [field]: { equals: val, mode: 'insensitive' } })),
            });
            return;
        }

        where[field] = values.length === 1 ? values[0] : { in: values };
    };

    applyHeaderFilter('assesmentOfId', lspId);
    applyHeaderFilter('serviceId', serviceId);
    applyHeaderFilter('subServiceId', subServiceId);
    applyHeaderFilter('domainId', domainId);
    applyHeaderFilter('locationId', locationId);
    applyHeaderFilter('demandedById', demandedById);
    applyHeaderFilter('assessmentNo', assessmentNo, { caseInsensitiveContains: true });
    applyHeaderFilter('status', status, { caseInsensitiveEquals: true });

    // Date range filter strictly on createdAt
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

        andConditions.push({ createdAt: dateCondition });
    }

    if (andConditions.length > 0) {
        where.AND = andConditions;
    }

    const isCertificate = reportType === 'certificate';
    const headerModel = assessmentRepository.getHeaderModel(prisma);
    const take = Number(limit) || 50;
    const skip = (Math.max(1, Number(page)) - 1) * take;

    const [totalRecords, headers] = await Promise.all([
        headerModel.count({ where }),
        headerModel.findMany({
            where,
            skip,
            take,
            orderBy: { createdAt: 'desc' },
            include: {
                assesmentOf: {
                    select: {
                        id: true,
                        companyName: true,
                        shipperType: { select: { id: true, codeValue: true, description: true } },
                    },
                },
                demandedBy: { select: { id: true, companyName: true } },
                service: { select: { id: true, serviceCode: true, nameCode: true } },
                subService: { select: { id: true, name: true, description: true } },
                domain: { select: { id: true, codeValue: true, description: true } },
                location: { select: { id: true, branchName: true, nameCode: true } },
                parameters: (includeDetails && !isCertificate) ? {
                    where: { deleted: false },
                    orderBy: { createdAt: 'asc' },
                    include: {
                        mainParameter: { select: { id: true, codeValue: true, description: true } },
                        domain: { select: { id: true, codeValue: true, description: true } },
                        service: { select: { id: true, nameCode: true, serviceCode: true } },
                        subService: { select: { id: true, name: true, description: true } },
                        overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                    },
                } : {
                    where: { deleted: false },
                    orderBy: { createdAt: 'asc' },
                    select: {
                        id: true,
                        rating: true,
                        weightage: true,
                        ...(isCertificate ? {
                            remarks: true,
                            answer: true,
                            overallGroupingValueId: true,
                            overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                            parameter: {
                                select: {
                                    overallGroupingValueId: true,
                                    overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                                },
                            },
                        } : {}),
                        service: { select: { id: true, nameCode: true, serviceCode: true } },
                        subService: { select: { id: true, name: true, description: true } },
                        domain: { select: { id: true, codeValue: true, description: true } },
                    },
                },
            },
        }),
    ]);

    if (includeDetails && reportType === 'gap') {
        const paramIds = headers.flatMap((h) => (h.parameters || []).map((p) => p.id)).filter(Boolean);
        if (paramIds.length > 0) {
            try {
                const actionPlanRows = await prisma.$queryRawUnsafe(
                    `SELECT id, "actionPlan" FROM "ASM_Assessment_Parameter" WHERE id = ANY($1::text[])`,
                    paramIds
                );
                const actionPlanMap = new Map(actionPlanRows.map((r) => [r.id, r.actionPlan ?? '']));
                for (const h of headers) {
                    for (const p of h.parameters || []) {
                        p.actionPlan = actionPlanMap.get(p.id) ?? '';
                    }
                }
            } catch (_) {}
        }
    }

    const certWeightOverride = params.weightages ?? params.coreParameters;
    const isCertificateJson = isCertificate && String(params.format || '').toLowerCase() === 'json';
    let savedCertConfig = null;
    if (isCertificate && !isCertificateJson && !hasExplicitCustomWeights(certWeightOverride)) {
        savedCertConfig = await assessmentRepository.getSavedShipperWeightageConfig(prisma, user, null, false);
    }
    const data = headers.map((h) => {
        const summary = buildAssessmentHeaderSummary(h);
        if (isCertificate) {
            if (isCertificateJson) {
                return buildCertificateJsonMeta(summary, h.parameters || []);
            }
            const itemWeights = hasExplicitCustomWeights(certWeightOverride)
                ? certWeightOverride
                : savedCertConfig;
            return buildCertificateData(summary, h.parameters || [], itemWeights);
        }
        if (!includeDetails) {
            return summary;
        }
        return {
            ...summary,
            details: reportType === 'gap'
                ? mapGapReportDetails(summary, h.parameters || [])
                : mapAssessmentReportDetails(summary, h.parameters || []),
        };
    });

    return {
        message: 'LSP Assessment list fetched successfully',
        data: {
            totalRecords,
            totalPages: Math.ceil(totalRecords / take),
            currentPage: Number(page) || 1,
            data,
        },
    };
};

/**
 * 1. LSP Assessment Report (JSON)
 */
assessmentReportService.getLspAssessmentReport = async (assessmentId, user = null) => {
    const { header, parameters } = await assessmentReportService.getBaseAssessment(assessmentId, user);

    return {
        reportTitle: 'LSP Assessment Report',
        header,
        details: mapAssessmentReportDetails(header, parameters),
    };
};

/**
 * 2. LSP Gap Report (JSON) - Only parameters where rating < 6
 */
assessmentReportService.getLspGapReport = async (assessmentId, user = null) => {
    const { header, parameters } = await assessmentReportService.getBaseAssessment(assessmentId, user);

    return {
        reportTitle: 'LSP Gap Report',
        header,
        details: mapGapReportDetails(header, parameters),
    };
};

const resolveConfiguredCoreGroups = (weightagesInput = {}, coreParametersInput = null) => {
    let parsedCoreParams = coreParametersInput;
    if (typeof parsedCoreParams === 'string' && parsedCoreParams.trim()) {
        try {
            parsedCoreParams = JSON.parse(parsedCoreParams);
        } catch (_) {
            parsedCoreParams = null;
        }
    }

    if (Array.isArray(weightagesInput) && (!Array.isArray(parsedCoreParams) || parsedCoreParams.length === 0)) {
        parsedCoreParams = weightagesInput;
    }

    if (Array.isArray(parsedCoreParams) && parsedCoreParams.length > 0) {
        return parsedCoreParams.map((item, idx) => {
            const codeValue = String(item?.overallGroup || item?.codeValue || item?.coreParameter || item?.name || '').trim();
            const matched = matchCoreGroup(codeValue);
            return {
                sNo: idx + 1,
                id: item?.id ? String(item.id).trim() : null,
                coreGroupId: matched?.id || null,
                coreParameter: codeValue || matched?.name || '-',
                category: matched?.category || codeValue || '-',
                weightage: Number(item?.weightage) || 0,
                inputRemarks: item?.remarks !== undefined && item?.remarks !== null ? String(item.remarks).trim() : '',
                hasInputRemarks: item?.remarks !== undefined,
            };
        });
    }

    let parsedWeightInput = {};
    if (typeof weightagesInput === 'string' && weightagesInput.trim()) {
        try {
            parsedWeightInput = JSON.parse(weightagesInput);
        } catch (_) {
            parsedWeightInput = {};
        }
    } else if (weightagesInput && typeof weightagesInput === 'object' && !Array.isArray(weightagesInput)) {
        parsedWeightInput = weightagesInput;
    }

    const legacyKeyByGroupId = {
        1: 'statutoryBharat',
        2: 'sectorMandatory',
        3: 'statutoryGlobal',
        4: 'sectorPreferred',
        5: 'clientSpecific',
    };

    return CORE_GROUPS.map((cg) => {
        const legacyKey = legacyKeyByGroupId[cg.id];
        let weight = cg.defaultWeightage;
        if (parsedWeightInput[legacyKey] !== undefined) {
            weight = Number(parsedWeightInput[legacyKey]) || 0;
        } else if (parsedWeightInput[cg.id] !== undefined) {
            weight = Number(parsedWeightInput[cg.id]) || 0;
        } else if (parsedWeightInput[cg.category] !== undefined) {
            weight = Number(parsedWeightInput[cg.category]) || 0;
        }

        return {
            sNo: cg.id,
            id: null,
            coreGroupId: cg.id,
            coreParameter: cg.name,
            category: cg.category,
            weightage: weight,
            inputRemarks: '',
        };
    });
};

const scoreParametersAgainstCoreGroups = (parameters = [], configuredGroups = [], options = {}) => {
    const buckets = configuredGroups.map(() => ({
        scoreSum: 0,
        maxScoreSum: 0,
        count: 0,
        remarks: [],
    }));

    for (const p of parameters) {
        const effectiveGrouping = p.overallGroupingValue || p.parameter?.overallGroupingValue || null;
        const groupId = p.overallGroupingValueId || p.parameter?.overallGroupingValueId || effectiveGrouping?.id || null;
        const groupStr = effectiveGrouping?.codeValue || effectiveGrouping?.description || '';
        const matchedGroup = matchCoreGroup(groupStr);
        const normalizedStr = String(groupStr).trim().toLowerCase();

        const targetIdx = configuredGroups.findIndex((cfg) => {
            if (cfg.id && groupId && cfg.id === groupId) return true;
            if (cfg.coreGroupId && matchedGroup && cfg.coreGroupId === matchedGroup.id) return true;
            if (normalizedStr && cfg.coreParameter.toLowerCase() === normalizedStr) return true;
            return false;
        });

        if (targetIdx === -1) continue;

        const { rating, score, maxScore } = computeParameterScore(p);
        buckets[targetIdx].maxScoreSum += maxScore;
        if (rating !== null) {
            buckets[targetIdx].scoreSum += score;
            buckets[targetIdx].count += 1;
            const remarkText = p.remarks || p.answer;
            if (remarkText) buckets[targetIdx].remarks.push(remarkText);
        }
    }

    let totalWeightage = 0;
    let totalScore = 0;
    const coreParameters = [];

    configuredGroups.forEach((cfg, idx) => {
        const w = Number(cfg.weightage) || 0;
        if (w <= 0) return;

        const bucket = buckets[idx];
        const ratio = bucket.maxScoreSum > 0 ? (bucket.scoreSum / bucket.maxScoreSum) : 0;
        const calculatedScore = Number((ratio * w).toFixed(2));
        totalWeightage += w;
        totalScore += calculatedScore;

        const uniqueRemarks = Array.from(new Set(bucket.remarks));
        const remarksSummary = (options.preferInputRemarks && cfg.hasInputRemarks)
            ? (cfg.inputRemarks || '-')
            : (uniqueRemarks.length > 0 ? uniqueRemarks.slice(0, 2).join('; ') : (cfg.inputRemarks || '-'));

        coreParameters.push({
            sNo: coreParameters.length + 1,
            id: cfg.id || undefined,
            coreParameter: cfg.coreParameter,
            category: cfg.category,
            weightage: w,
            score: calculatedScore,
            parametersEvaluated: bucket.count,
            remarks: remarksSummary,
        });
    });

    const totalScoreRounded = Number(totalScore.toFixed(2));
    const scorePercentage = totalWeightage > 0 ? Number(((totalScoreRounded / totalWeightage) * 100).toFixed(2)) : 0;

    return {
        coreParameters,
        totalWeightage,
        totalScore: totalScoreRounded,
        scorePercentage,
        ratingInfo: evaluateCsrlscRating(scorePercentage),
        ratingLabel: getRatingLabel(scorePercentage),
    };
};

const hasExplicitCustomWeights = (customWeights) => {
    if (!customWeights) return false;
    if (Array.isArray(customWeights)) return customWeights.length > 0;
    if (typeof customWeights === 'string') return customWeights.trim().length > 0;
    if (typeof customWeights === 'object') return Object.keys(customWeights).length > 0;
    return false;
};

const buildUniqueOverallGroupConfigs = (parameters = []) => {
    const groupMap = new Map();

    for (const p of parameters) {
        const effectiveGrouping = p.overallGroupingValue || p.parameter?.overallGroupingValue || null;
        const groupId = p.overallGroupingValueId || p.parameter?.overallGroupingValueId || effectiveGrouping?.id || null;
        const groupName = String(effectiveGrouping?.codeValue || effectiveGrouping?.description || '').trim();
        if (!groupId && !groupName) continue;

        const key = groupId || groupName.toLowerCase();
        const paramWeight = (p.weightage !== null && p.weightage !== undefined && !isNaN(p.weightage)) ? Number(p.weightage) : 0;

        if (!groupMap.has(key)) {
            const matched = matchCoreGroup(groupName);
            groupMap.set(key, {
                sNo: groupMap.size + 1,
                id: groupId,
                coreGroupId: matched?.id || null,
                coreParameter: groupName || matched?.name || '-',
                category: matched?.category || groupName || '-',
                weightage: 0,
                inputRemarks: '',
            });
        }

        const entry = groupMap.get(key);
        entry.weightage = Number((entry.weightage + paramWeight).toFixed(2));
    }

    return Array.from(groupMap.values());
};

const buildCertificateJsonMeta = (headerSummary, parameters = []) => {
    const uniqueGroups = buildUniqueOverallGroupConfigs(parameters).map((g, idx) => ({
        sNo: idx + 1,
        id: g.id || undefined,
        overallGroup: g.coreParameter,
    }));

    return {
        id: headerSummary.id,
        assessmentNo: headerSummary.assessmentNo,
        lspName: headerSummary.lspName,
        assessmentDate: headerSummary.assessmentDate,
        issuedOn: headerSummary.issuedOn,
        subService: headerSummary.subService,
        coreParameters: uniqueGroups,
    };
};

const buildCertificateData = (headerSummary, parameters = [], customWeights = {}) => {
    const configuredGroups = hasExplicitCustomWeights(customWeights)
        ? resolveConfiguredCoreGroups(customWeights)
        : buildUniqueOverallGroupConfigs(parameters);
    const {
        coreParameters,
        totalWeightage,
        totalScore: totalScoreRounded,
        scorePercentage,
        ratingInfo,
        ratingLabel,
    } = scoreParametersAgainstCoreGroups(parameters, configuredGroups, { preferInputRemarks: true });

    return {
        id: headerSummary.id,
        assessmentNo: headerSummary.assessmentNo,
        reportTitle: 'LSP Certificate',
        title: 'LSP Certificate',
        lspName: headerSummary.lspName,
        assessmentDate: headerSummary.assessmentDate,
        issuedOn: headerSummary.issuedOn,
        subService: headerSummary.subService,
        coreParameters,
        totalWeightage,
        totalScore: totalScoreRounded,
        scorePercentage,
        auditOutput: ratingInfo.auditOutput,
        stars: ratingInfo.stars,
        starCount: ratingInfo.starCount,
        rating: ratingLabel,
        support: ratingInfo.support,
        header: headerSummary,
    };
};

/**
 * 3. LSP Certificate (JSON or Full Data) - Unique overallGroup core parameters & user-input weighted scoring
 */
assessmentReportService.getLspCertificate = async (assessmentId, user = null, customWeights = {}, options = {}) => {
    const { header, parameters } = await assessmentReportService.getBaseAssessment(assessmentId, user);
    if (String(options?.format || '').toLowerCase() === 'json') {
        return buildCertificateJsonMeta(header, parameters);
    }

    let effectiveWeights = customWeights;
    if (!hasExplicitCustomWeights(effectiveWeights)) {
        const requireMatch = options?.requireMatchingAssessment !== false;
        const savedWeights = await assessmentRepository.getSavedShipperWeightageConfig(
            prisma,
            user,
            assessmentId,
            requireMatch
        );
        if (savedWeights) {
            effectiveWeights = savedWeights;
        }
    }

    return buildCertificateData(header, parameters, effectiveWeights);
};

/**
 * Generates selected LSP Certificate from Shipper Report using explicit or persisted Shipper weightageConfiguration
 */
assessmentReportService.getShipperSelectedCertificate = async (assessmentId, user = null, customWeights = null) => {
    return assessmentReportService.getLspCertificate(assessmentId, user, customWeights, {
        requireMatchingAssessment: false,
    });
};

/**
 * Generates selected LSP Certificate(s) from Shipper Report by assessmentNo/filters using explicit or persisted Shipper weightageConfiguration
 */
assessmentReportService.getShipperSelectedCertificatesByFilter = async (params = {}, user = null, customWeights = null) => {
    let effectiveWeights = customWeights;
    if (!hasExplicitCustomWeights(effectiveWeights)) {
        effectiveWeights = await assessmentRepository.getSavedShipperWeightageConfig(prisma, user, null, false);
    }

    const listResult = await assessmentReportService.getLspAssessmentList({
        fromDate: params.fromDate,
        toDate: params.toDate,
        clientId: params.clientId,
        assessmentNo: params.assessmentNo,
        filters: params.filters,
        weightages: effectiveWeights,
        reportType: 'certificate',
        format: 'pdf',
        limit: 10000,
    }, user);

    return listResult.data?.data || [];
};

/**
 * 4. Shipper Report (JSON) - Ranked List of LSPs based on customizable core parameter weightages
 */
assessmentReportService.getShipperReport = async (filters = {}, user = null) => {
    const {
        serviceId,
        subServiceIds = [],
        domainIds = [],
        weightages = {},
        coreParameters = null,
        selectedAssessmentId,
        clientId,
    } = filters;

    const cleanSubServiceIds = (Array.isArray(subServiceIds) ? subServiceIds : [subServiceIds])
        .map((v) => (v ? String(v).trim() : ''))
        .filter(Boolean);
    const cleanDomainIds = (Array.isArray(domainIds) ? domainIds : [domainIds])
        .map((v) => (v ? String(v).trim() : ''))
        .filter(Boolean);

    // Build Prisma where clause
    const andConditions = [];
    if (serviceId) {
        andConditions.push({
            OR: [
                { serviceId },
                { parameters: { some: { deleted: false, serviceId } } },
            ],
        });
    }
    if (cleanSubServiceIds.length > 0) {
        andConditions.push({
            OR: [
                { subServiceId: { in: cleanSubServiceIds } },
                { parameters: { some: { deleted: false, subServiceId: { in: cleanSubServiceIds } } } },
            ],
        });
    }
    if (cleanDomainIds.length > 0) {
        andConditions.push({
            OR: [
                { domainId: { in: cleanDomainIds } },
                { parameters: { some: { deleted: false, domainId: { in: cleanDomainIds } } } },
            ],
        });
    }

    const where = {
        deleted: false,
        assesmentOf: {
            deleted: false,
            shipperType: {
                codeValue: {
                    in: ALLOWED_REPORT_SHIPPER_TYPES,
                    mode: 'insensitive',
                },
            },
        },
        ...(andConditions.length > 0 ? { AND: andConditions } : {}),
    };

    // Multi-tenant client scoping
    if (user) {
        const role = String(user.role || '').trim().toLowerCase();
        const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true;
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
        if (isSuperAdmin || isClient1000Or1001) {
            if (clientId !== undefined && clientId !== null && clientId !== '') {
                const parsedClientId = Number(clientId);
                if (Number.isInteger(parsedClientId) && parsedClientId > 0) {
                    where.clientId = parsedClientId;
                }
            }
        } else if (user.clientId) {
            where.clientId = Number(user.clientId);
        }
    }

    const hasSearchWeightInput = hasExplicitCustomWeights(coreParameters) || hasExplicitCustomWeights(weightages);
    let effectiveWeightageInput = weightages;
    let effectiveCoreParamInput = coreParameters;
    if (!hasSearchWeightInput && selectedAssessmentId) {
        const savedWeights = await assessmentRepository.getSavedShipperWeightageConfig(prisma, user, selectedAssessmentId, false);
        if (savedWeights) {
            effectiveCoreParamInput = savedWeights;
        }
    }

    const configuredGroups = resolveConfiguredCoreGroups(effectiveWeightageInput, effectiveCoreParamInput);
    const totalConfiguredWeightage = configuredGroups.reduce((a, g) => a + (Number(g.weightage) || 0), 0);

    // Resolve filter display names + fetch matching assessments in parallel
    const headerModel = assessmentRepository.getHeaderModel(prisma);
    const [serviceDoc, subServiceDocs, domainDocs, assessments] = await Promise.all([
        serviceId
            ? prisma.MST_OPS_Service.findUnique({ where: { id: serviceId }, select: { nameCode: true, serviceCode: true } })
            : Promise.resolve(null),
        cleanSubServiceIds.length > 0
            ? prisma.MST_OPS_Sub_Service.findMany({ where: { id: { in: cleanSubServiceIds } }, select: { name: true, description: true } })
            : Promise.resolve([]),
        cleanDomainIds.length > 0
            ? prisma.MST_GBL_GeneralCode.findMany({ where: { id: { in: cleanDomainIds } }, select: { codeValue: true, description: true } })
            : Promise.resolve([]),
        headerModel.findMany({
            where,
            include: {
                assesmentOf: {
                    select: {
                        id: true,
                        companyName: true,
                        cin: true,
                        shipperType: { select: { id: true, codeValue: true, description: true } },
                    },
                },
                demandedBy: { select: { id: true, companyName: true } },
                service: { select: { id: true, serviceCode: true, nameCode: true } },
                subService: { select: { id: true, name: true, description: true } },
                domain: { select: { id: true, codeValue: true, description: true } },
                location: { select: { id: true, branchName: true, nameCode: true } },
                parameters: {
                    where: { deleted: false },
                    include: {
                        overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                        parameter: {
                            select: {
                                overallGroupingValueId: true,
                                overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                            },
                        },
                        domain: { select: { id: true, codeValue: true, description: true } },
                        service: { select: { id: true, serviceCode: true, nameCode: true } },
                        subService: { select: { id: true, name: true, description: true } },
                    },
                },
            },
            orderBy: { createdAt: 'desc' },
        }),
    ]);

    const lspResults = [];

    for (const a of assessments) {
        const lspName = a.assesmentOf?.companyName || 'N/A';
        const params = a.parameters || [];

        const services = [a.service?.nameCode || a.service?.serviceCode];
        const subServices = [a.subService?.name || a.subService?.description];
        const domains = [a.domain?.codeValue || a.domain?.description];

        for (const p of params) {
            if (p.service?.nameCode || p.service?.serviceCode) services.push(p.service.nameCode || p.service.serviceCode);
            if (p.subService?.name || p.subService?.description) subServices.push(p.subService.name || p.subService.description);
            if (p.domain?.codeValue || p.domain?.description) domains.push(p.domain.codeValue || p.domain.description);
        }

        const headerSummary = buildAssessmentHeaderSummary(a);
        const overallRatingLabel = getRatingLabel(headerSummary.scorePercentage);

        const {
            coreParameters: scoredCoreParameters,
            totalScore: scoreRounded,
        } = scoreParametersAgainstCoreGroups(params, configuredGroups);

        lspResults.push({
            assessmentId: a.id,
            assessmentNo: a.assessmentNo,
            lsp: lspName,
            shipperType: a.assesmentOf?.shipperType?.codeValue || 'N/A',
            service: formatCommaSeparated(services),
            subService: formatCommaSeparated(subServices),
            domain: formatCommaSeparated(domains),
            assessmentDate: formatDate(a.createdAt),
            issuedOn: formatDate(a.toBeCompletedBy),
            score: scoreRounded,
            overallScore: headerSummary.overallScore,
            maxScore: headerSummary.maxScore,
            scorePercentage: headerSummary.scorePercentage,
            auditOutput: headerSummary.auditOutput,
            stars: headerSummary.stars,
            starCount: headerSummary.starCount,
            rating: overallRatingLabel,
            support: headerSummary.support,
            status: a.status,
            coreParameters: scoredCoreParameters,
        });
    }

    // Order by highest to lowest rating/score
    lspResults.sort((x, y) => y.starCount - x.starCount || y.scorePercentage - x.scorePercentage || y.score - x.score);

    const weightageTable = configuredGroups.map((cg, idx) => ({
        sNo: idx + 1,
        id: cg.id || undefined,
        coreParameter: cg.coreParameter,
        category: cg.category,
        weightage: cg.weightage,
        ...(cg.inputRemarks ? { remarks: cg.inputRemarks } : {}),
    }));

    if (hasSearchWeightInput || !selectedAssessmentId) {
        await assessmentRepository.saveShipperWeightageConfig(
            prisma,
            user,
            weightageTable,
            lspResults.map((l) => l.assessmentId)
        );
    }

    let selectedCertificate = null;
    if (selectedAssessmentId) {
        const certWeights = hasSearchWeightInput ? (effectiveCoreParamInput || effectiveWeightageInput) : weightageTable;
        selectedCertificate = await assessmentReportService.getLspCertificate(selectedAssessmentId, user, certWeights, {
            requireMatchingAssessment: false,
        });
    }

    return {
        reportTitle: 'Shipper Report',
        inputs: {
            serviceId: serviceId || null,
            serviceName: serviceDoc ? (serviceDoc.nameCode || serviceDoc.serviceCode) : 'All',
            subServiceIds: cleanSubServiceIds,
            subServiceName: subServiceDocs.length > 0
                ? formatCommaSeparated(subServiceDocs.map((s) => s.name || s.description))
                : 'All',
            domainIds: cleanDomainIds,
            domainName: domainDocs.length > 0
                ? formatCommaSeparated(domainDocs.map((d) => d.codeValue || d.description))
                : 'All',
        },
        weightageConfiguration: weightageTable,
        totalWeightage: totalConfiguredWeightage,
        lsps: lspResults,
        selectedCertificate,
    };
};

/**
 * --------------------------------------------------------------------------
 * EXCEL EXPORT WORKBOOK GENERATORS (ExcelJS)
 * --------------------------------------------------------------------------
 */

const applyHeaderStyling = (row, bgHex = '1F4E79') => {
    row.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: bgHex },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' },
        };
    });
};

const applyDataRowStyling = (row, isOdd = false) => {
    row.eachCell((cell) => {
        cell.font = { size: 10 };
        cell.border = {
            top: { style: 'thin', color: { argb: 'FFD3D3D3' } },
            left: { style: 'thin', color: { argb: 'FFD3D3D3' } },
            bottom: { style: 'thin', color: { argb: 'FFD3D3D3' } },
            right: { style: 'thin', color: { argb: 'FFD3D3D3' } },
        };
        if (isOdd) {
            cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFF9FAFB' },
            };
        }
    });
};

const autoFitColumns = (worksheet) => {
    worksheet.columns.forEach((col) => {
        let maxLen = 12;
        col.eachCell({ includeEmpty: false }, (cell) => {
            const str = cell.value ? String(cell.value) : '';
            if (str.length > maxLen) {
                maxLen = Math.min(str.length, 60);
            }
        });
        col.width = maxLen + 3;
    });
};

const appendAssessmentSectionToWorksheet = (ws, h, details, options = {}) => {
    const {
        isGap = false,
        includeAssessmentNo = false,
        themeHex = isGap ? 'C00000' : '1F4E79',
    } = options;
    const fontArgb = `FF${themeHex}`;

    const addMetaRow = (label, value, label2 = null, value2 = null) => {
        const row = ws.addRow(label2 ? [label, value, label2, value2] : [label, value]);
        row.getCell(1).font = { name: 'Calibri', bold: true, size: 10, color: { argb: fontArgb } };
        row.getCell(2).font = { name: 'Calibri', size: 10 };
        if (label2) {
            row.getCell(3).font = { name: 'Calibri', bold: true, size: 10, color: { argb: fontArgb } };
            row.getCell(4).font = { name: 'Calibri', size: 10 };
        }
        return row;
    };

    if (includeAssessmentNo && h.assessmentNo) {
        const banner = ws.addRow([`Assessment No: ${h.assessmentNo}`]);
        banner.getCell(1).font = { name: 'Calibri', bold: true, size: 11, color: { argb: fontArgb } };
    }

    addMetaRow('LSP Name', h.lspName || '-');
    addMetaRow('Assessment Date', h.assessmentDate || '-');
    addMetaRow('Service', h.service || '-');
    addMetaRow('Sub Service', h.subService || '-');
    addMetaRow('Domain', h.domain || '-');
    addMetaRow('Locations', h.locations || '-');
    addMetaRow('Demanded By', h.demandedBy || '-');
    addMetaRow('Overall Score', h.overallScore || 0, 'Max Score', h.maxScore || 0);

    ws.addRow([]);

    const headers = isGap
        ? ['Service-Subservice', 'Domain', 'Overall Group', 'Main Parameter', 'Sub Parameter', 'Action Plan', 'Remarks']
        : ['Service-Subservice', 'Domain', 'Overall Group', 'Main Parameter', 'Sub Parameter', 'Rating', 'Assessor Remarks'];

    const tableHeader = ws.addRow(headers);
    tableHeader.height = 24;
    applyHeaderStyling(tableHeader, themeHex);

    (details || []).forEach((row, idx) => {
        const r = isGap
            ? ws.addRow([
                row.serviceSubservice || '-',
                row.domain || '-',
                row.overallGroup || '-',
                row.mainParameter || '-',
                row.subParameter || '-',
                row.actionPlan || '-',
                row.remarks || '-',
            ])
            : ws.addRow([
                row.serviceSub || row.serviceSubservice || '-',
                row.domain || '-',
                row.overallGroup || '-',
                row.mainParam || row.mainParameter || '-',
                row.subParam || row.subParameter || '-',
                (row.stars && row.stars !== '-') ? row.stars : (row.rating !== null && row.rating !== undefined ? row.rating : '-'),
                row.assessorRemarks || '',
            ]);

        if (!isGap) {
            r.getCell(6).alignment = { vertical: 'middle', horizontal: 'center' };
        }
        applyDataRowStyling(r, idx % 2 === 1);
    });
};

/**
 * Generate LSP Assessment Report Workbook
 */
assessmentReportService.buildLspAssessmentReportWorkbook = async (reportData) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'CSRLSC System';
    wb.created = new Date();

    const ws = wb.addWorksheet('LSP Assessment Report');

    // 1. Report Title (Clean banner merged across columns A1:G1)
    const titleRow = ws.addRow(['LSP ASSESSMENT REPORT']);
    titleRow.height = 30;
    ws.mergeCells('A1:G1');
    const titleCell = ws.getCell('A1');
    titleCell.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1F4E79' },
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.addRow([]);

    appendAssessmentSectionToWorksheet(ws, reportData.header || {}, reportData.details || [], {
        isGap: false,
        themeHex: '1F4E79',
    });

    autoFitColumns(ws);

    const minWidths = [22, 20, 22, 24, 32, 16, 36];
    minWidths.forEach((minW, idx) => {
        if (ws.getColumn(idx + 1).width < minW) {
            ws.getColumn(idx + 1).width = minW;
        }
    });

    return wb;
};

/**
 * Generate LSP Gap Report Workbook
 */
assessmentReportService.buildLspGapReportWorkbook = async (reportData) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'CSRLSC System';
    wb.created = new Date();

    const ws = wb.addWorksheet('LSP Gap Report');

    // 1. Report Title Banner
    const titleRow = ws.addRow(['LSP GAP REPORT']);
    titleRow.height = 30;
    ws.mergeCells('A1:G1');
    const titleCell = ws.getCell('A1');
    titleCell.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFC00000' },
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.addRow([]);

    appendAssessmentSectionToWorksheet(ws, reportData.header || {}, reportData.details || [], {
        isGap: true,
        themeHex: 'C00000',
    });

    autoFitColumns(ws);

    const minWidths = [22, 20, 22, 24, 32, 28, 36];
    minWidths.forEach((minW, idx) => {
        if (ws.getColumn(idx + 1).width < minW) {
            ws.getColumn(idx + 1).width = minW;
        }
    });

    return wb;
};

/**
 * Generate LSP Certificate Workbook
 */
assessmentReportService.buildLspCertificateWorkbook = async (certData) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'CSRLSC System';
    wb.created = new Date();

    const ws = wb.addWorksheet('LSP Certificate');

    // 1. Report Title Banner
    const titleRow = ws.addRow(['LSP CERTIFICATE']);
    titleRow.height = 30;
    ws.mergeCells('A1:E1');
    const titleCell = ws.getCell('A1');
    titleCell.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF2F5597' },
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.addRow([]);

    // 2. Metadata Block
    const addMetaRow = (label, value) => {
        const row = ws.addRow([label, value]);
        row.getCell(1).font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF2F5597' } };
        row.getCell(2).font = { name: 'Calibri', size: 10 };
        return row;
    };

    addMetaRow('LSP Name:', certData.lspName || '-');
    addMetaRow('Assessment Date:', certData.assessmentDate || '-');
    addMetaRow('Issued on:', certData.issuedOn || '-');
    addMetaRow('Sub Service:', certData.subService || '-');

    ws.addRow([]);

    // 3. Table Header
    const tableHeader = ws.addRow([
        'S.No.',
        'Core Parameters',
        'Weightage (Show only >0)',
        'Score',
        'Remarks',
    ]);
    tableHeader.height = 24;
    applyHeaderStyling(tableHeader, '2F5597');

    // 4. Core Parameter Rows (already filtered to weightage > 0)
    (certData.coreParameters || []).forEach((cp, idx) => {
        const r = ws.addRow([
            cp.sNo,
            cp.coreParameter,
            `${cp.category} (${cp.weightage}%)`,
            cp.score,
            cp.remarks || '-',
        ]);
        r.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
        r.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };
        applyDataRowStyling(r, idx % 2 === 1);
    });

    const totalRow = ws.addRow([
        '',
        'Total',
        `${certData.totalWeightage || 0}%`,
        certData.totalScore || 0,
        '',
    ]);
    totalRow.font = { bold: true };
    totalRow.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };
    totalRow.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };
    totalRow.eachCell((c) => {
        c.border = { top: { style: 'thin' }, bottom: { style: 'double' } };
    });

    const ratingDisplay = certData.stars ? `${certData.rating} (${certData.stars})` : (certData.rating || '-');
    const ratingRow = ws.addRow([
        '',
        'Rating',
        '',
        ratingDisplay,
        '',
    ]);
    ratingRow.font = { bold: true, size: 12, color: { argb: 'FF1F4E79' } };

    autoFitColumns(ws);

    const minWidths = [10, 40, 30, 18, 36];
    minWidths.forEach((minW, idx) => {
        if (ws.getColumn(idx + 1).width < minW) {
            ws.getColumn(idx + 1).width = minW;
        }
    });

    return wb;
};

/**
 * Generate Shipper Report Workbook
 */
assessmentReportService.buildShipperReportWorkbook = async (reportData) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'CSRLSC System';
    wb.created = new Date();

    const ws = wb.addWorksheet('Shipper Report');
    const inputs = reportData.inputs || {};

    // 1. Report Title Banner
    const titleRow = ws.addRow(['SHIPPER REPORT']);
    titleRow.height = 30;
    ws.mergeCells('A1:I1');
    const titleCell = ws.getCell('A1');
    titleCell.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1F4E79' },
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.addRow([]);

    // 2. Inputs Metadata Block
    const addInputRow = (label, value) => {
        const row = ws.addRow([label, value]);
        row.getCell(1).font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF1F4E79' } };
        row.getCell(2).font = { name: 'Calibri', size: 10 };
        return row;
    };

    addInputRow('Service:', inputs.serviceName || 'All');
    addInputRow('Sub Service:', inputs.subServiceName || 'All');
    addInputRow('Domain:', inputs.domainName || 'All');

    ws.addRow([]);

    // 3. Configured Weightage Table
    const weightHeader = ws.addRow([
        'S.No.',
        'Core Parameters',
        'Category',
        'Configured Weightage (%)',
    ]);
    weightHeader.height = 24;
    applyHeaderStyling(weightHeader, '548235');

    (reportData.weightageConfiguration || []).forEach((w, idx) => {
        const r = ws.addRow([
            w.sNo,
            w.coreParameter,
            w.category,
            w.weightage,
        ]);
        r.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
        r.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };
        applyDataRowStyling(r, idx % 2 === 1);
    });

    const totalWeightRow = ws.addRow([
        '',
        'Total',
        '',
        reportData.totalWeightage,
    ]);
    totalWeightRow.font = { bold: true };
    totalWeightRow.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };
    totalWeightRow.eachCell((c) => {
        c.border = { top: { style: 'thin' }, bottom: { style: 'double' } };
    });

    ws.addRow([]);
    const dispRow = ws.addRow(['Display:', 'List of LSP ordered highest to lowest Rating']);
    dispRow.getCell(1).font = { bold: true, color: { argb: 'FF1F4E79' } };
    dispRow.getCell(2).font = { bold: true };

    // 4. Ranked LSP List
    const lspHeader = ws.addRow([
        'Assessment No',
        'LSP Name',
        'Shipper Type',
        'Service',
        'Sub Service',
        'Domain',
        'Assessment Date',
        'Score',
        'Rating',
    ]);
    lspHeader.height = 24;
    applyHeaderStyling(lspHeader, '1F4E79');

    (reportData.lsps || []).forEach((lsp, idx) => {
        const ratingDisplay = lsp.stars ? `${lsp.rating} (${lsp.stars})` : (lsp.rating || '-');
        const r = ws.addRow([
            lsp.assessmentNo,
            lsp.lsp,
            lsp.shipperType || '-',
            lsp.service,
            lsp.subService,
            lsp.domain,
            lsp.assessmentDate,
            lsp.score,
            ratingDisplay,
        ]);
        r.getCell(8).alignment = { vertical: 'middle', horizontal: 'center' };
        applyDataRowStyling(r, idx % 2 === 1);
    });

    // 5. Optional Selected LSP Certificate Section
    if (reportData.selectedCertificate) {
        const cert = reportData.selectedCertificate;
        ws.addRow([]);
        const certTitle = ws.addRow(['For Selected LSP:', 'LSP Certificate']);
        certTitle.font = { bold: true, size: 11, color: { argb: 'FF2F5597' } };
        addInputRow('LSP Name:', cert.lspName || '-');
        addInputRow('Assessment Date:', cert.assessmentDate || '-');
        addInputRow('Issued on:', cert.issuedOn || '-');
        addInputRow('Sub Service:', cert.subService || '-');

        const certHeader = ws.addRow([
            'S.No.',
            'Core Parameters',
            'Weightage (Show only >0)',
            'Score',
            'Remarks',
        ]);
        certHeader.height = 22;
        applyHeaderStyling(certHeader, '2F5597');

        (cert.coreParameters || []).forEach((cp, idx) => {
            const r = ws.addRow([
                cp.sNo,
                cp.coreParameter,
                `${cp.category} (${cp.weightage}%)`,
                cp.score,
                cp.remarks || '-',
            ]);
            applyDataRowStyling(r, idx % 2 === 1);
        });

        const certTotal = ws.addRow(['', 'Total', `${cert.totalWeightage || 0}%`, cert.totalScore || 0, '']);
        certTotal.font = { bold: true };
        const certRating = ws.addRow(['', 'Rating', '', cert.stars ? `${cert.rating} (${cert.stars})` : (cert.rating || '-'), '']);
        certRating.font = { bold: true, color: { argb: 'FF1F4E79' } };
    }

    autoFitColumns(ws);

    const minWidths = [16, 28, 16, 22, 22, 18, 16, 12, 28];
    minWidths.forEach((minW, idx) => {
        if (ws.getColumn(idx + 1).width < minW) {
            ws.getColumn(idx + 1).width = minW;
        }
    });

    return wb;
};

/**
 * Stream Workbook directly to Express Response
 */
assessmentReportService.streamExcelResponse = async (wb, filename, res) => {
    const cleanFilename = (filename || 'Report').replace(/[^a-zA-Z0-9_\-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
};

/**
 * Generate LSP Assessment Report PDF
 */
assessmentReportService.buildLspAssessmentReportPdf = async (reportData) => {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
    const h = reportData.header || {};

    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) {
        doc.registerFont('Arial', 'C:/Windows/Fonts/arial.ttf');
        doc.font('Arial');
    }
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.registerFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf');
    }

    // Header Title Banner
    doc.rect(30, 30, 782, 30).fill('#1F4E79');
    doc.fillColor('#FFFFFF').fontSize(13);
    if (doc._font && doc._font.name === 'Arial-Bold') {
        doc.font('Arial-Bold');
    }
    doc.text('LSP ASSESSMENT REPORT', 30, 39, { align: 'center', width: 782 });

    // Metadata Key-Value Block
    const startY = 75;
    const col1X = 35;
    const col2X = 145;
    const col3X = 430;
    const col4X = 530;
    const rowHeight = 14;

    const renderMetaItem = (y, l1, v1, l2, v2) => {
        doc.fontSize(9);
        if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
        doc.fillColor('#1F4E79').text(l1, col1X, y);
        if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
        doc.fillColor('#333333').text(v1 || '-', col2X, y, { width: 270 });

        if (l2) {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fillColor('#1F4E79').text(l2, col3X, y);
            if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fillColor('#333333').text(v2 !== undefined ? String(v2) : '-', col4X, y, { width: 250 });
        }
    };

    renderMetaItem(startY, 'LSP Name:', `${h.lspName || '-'}${h.shipperType && h.shipperType !== 'N/A' ? ` (${h.shipperType})` : ''}`, 'Demanded By:', h.demandedBy);
    renderMetaItem(startY + rowHeight, 'Assessment Date:', h.assessmentDate, 'Locations:', h.locations);
    renderMetaItem(startY + rowHeight * 2, 'Service:', h.service, 'Domain:', h.domain);
    renderMetaItem(startY + rowHeight * 3, 'Sub Service:', h.subService, 'Overall Score / Max:', `${h.overallScore || 0} / ${h.maxScore || 0}`);

    // Table definition
    const table = {
        headers: [
            { label: 'Service-Sub', property: 'serviceSub', width: 115 },
            { label: 'Domain', property: 'domain', width: 75 },
            { label: 'Overall Group', property: 'overallGroup', width: 85 },
            { label: 'Main Param', property: 'mainParam', width: 105 },
            { label: 'Sub Param', property: 'subParam', width: 175 },
            { label: 'Rating', property: 'rating', width: 75, align: 'center' },
            { label: 'Assessor Remarks', property: 'assessorRemarks', width: 152 },
        ],
        rows: (reportData.details || []).map((row) => [
            row.serviceSub || row.serviceSubservice || '-',
            row.domain || '-',
            row.overallGroup || '-',
            row.mainParam || row.mainParameter || '-',
            row.subParam || row.subParameter || '-',
            (row.stars && row.stars !== '-') ? row.stars : (row.rating !== null && row.rating !== undefined ? String(row.rating) : '-'),
            row.assessorRemarks || '-',
        ]),
    };

    doc.y = startY + rowHeight * 4 + 10;

    await doc.table(table, {
        prepareHeader: () => {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fontSize(8).fillColor('#1F4E79');
        },
        prepareRow: (row, indexColumn, indexRow, rectRow, rectCell) => {
            if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fontSize(8).fillColor('#333333');
        },
    });

    doc.end();
    return doc;
};

/**
 * Generate LSP Gap Report PDF
 */
assessmentReportService.buildLspGapReportPdf = async (reportData) => {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
    const h = reportData.header || {};

    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) {
        doc.registerFont('Arial', 'C:/Windows/Fonts/arial.ttf');
        doc.font('Arial');
    }
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.registerFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf');
    }

    // Header Title Banner
    doc.rect(30, 30, 782, 30).fill('#C00000');
    doc.fillColor('#FFFFFF').fontSize(13);
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.font('Arial-Bold');
    }
    doc.text('LSP GAP REPORT', 30, 39, { align: 'center', width: 782 });

    // Metadata Key-Value Block
    const startY = 75;
    const col1X = 35;
    const col2X = 145;
    const col3X = 430;
    const col4X = 530;
    const rowHeight = 14;

    const renderMetaItem = (y, l1, v1, l2, v2) => {
        doc.fontSize(9);
        if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
        doc.fillColor('#C00000').text(l1, col1X, y);
        if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
        doc.fillColor('#333333').text(v1 || '-', col2X, y, { width: 270 });

        if (l2) {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fillColor('#C00000').text(l2, col3X, y);
            if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fillColor('#333333').text(v2 !== undefined ? String(v2) : '-', col4X, y, { width: 250 });
        }
    };

    renderMetaItem(startY, 'LSP Name:', h.lspName || '-', 'Demanded By:', h.demandedBy);
    renderMetaItem(startY + rowHeight, 'Assessment Date:', h.assessmentDate, 'Locations:', h.locations);
    renderMetaItem(startY + rowHeight * 2, 'Service:', h.service, 'Domain:', h.domain);
    renderMetaItem(startY + rowHeight * 3, 'Sub Service:', h.subService, 'Overall Score / Max:', `${h.overallScore || 0} / ${h.maxScore || 0}`);

    const table = {
        headers: [
            { label: 'Service-Subservice', property: 'serviceSubservice', width: 105 },
            { label: 'Domain', property: 'domain', width: 75 },
            { label: 'Overall Group', property: 'overallGroup', width: 90 },
            { label: 'Main Parameter', property: 'mainParameter', width: 105 },
            { label: 'Sub Parameter', property: 'subParameter', width: 147 },
            { label: 'Action Plan', property: 'actionPlan', width: 130 },
            { label: 'Remarks', property: 'remarks', width: 130 },
        ],
        rows: (reportData.details || []).map((row) => [
            row.serviceSubservice || '-',
            row.domain || '-',
            row.overallGroup || '-',
            row.mainParameter || '-',
            row.subParameter || '-',
            row.actionPlan || '-',
            row.remarks || '-',
        ]),
    };

    doc.y = startY + rowHeight * 4 + 10;

    await doc.table(table, {
        prepareHeader: () => {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fontSize(8).fillColor('#C00000');
        },
        prepareRow: () => {
            if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fontSize(8).fillColor('#333333');
        },
    });

    doc.end();
    return doc;
};

const drawStar = (doc, cx, cy, outerR, innerR, color = '#C59B27') => {
    const pts = [];
    for (let i = 0; i < 10; i++) {
        const angle = (Math.PI / 5) * i - Math.PI / 2;
        const r = i % 2 === 0 ? outerR : innerR;
        pts.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
    }
    doc.save();
    doc.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
        doc.lineTo(pts[i][0], pts[i][1]);
    }
    doc.closePath().fill(color);
    doc.restore();
};

const renderLspCertificatePage = async (doc, certData) => {
    const pageW = 841.89;
    const pageH = 595.28;
    const hasBold = fs.existsSync('C:/Windows/Fonts/arialbd.ttf');
    const hasRegular = fs.existsSync('C:/Windows/Fonts/arial.ttf');
    const setBold = () => { if (hasBold) doc.font('Arial-Bold'); };
    const setRegular = () => { if (hasRegular) doc.font('Arial'); };

    const navy = '#1B365D';
    const royal = '#2F5597';
    const gold = '#C59B27';
    const lightBg = '#F7F9FC';

    // Outer & inner decorative certificate frame
    doc.save();
    doc.rect(18, 18, pageW - 36, pageH - 36).lineWidth(3.5).strokeColor(navy).stroke();
    doc.rect(26, 26, pageW - 52, pageH - 52).lineWidth(1.2).strokeColor(gold).stroke();

    // Corner gold accents
    const cornerSize = 14;
    const corners = [
        [26, 26],
        [pageW - 26 - cornerSize, 26],
        [26, pageH - 26 - cornerSize],
        [pageW - 26 - cornerSize, pageH - 26 - cornerSize],
    ];
    corners.forEach(([x, y]) => {
        doc.rect(x, y, cornerSize, cornerSize).lineWidth(1.2).strokeColor(gold).stroke();
    });
    doc.restore();

    // Header Title Block
    setBold();
    doc.fontSize(9).fillColor(gold).text('CSRLSC LOGISTICS ASSESSMENT & CERTIFICATION', 40, 42, {
        align: 'center',
        width: pageW - 80,
        characterSpacing: 1.5,
    });

    doc.fontSize(24).fillColor(navy).text('LSP CERTIFICATE', 40, 58, {
        align: 'center',
        width: pageW - 80,
    });

    setRegular();
    doc.fontSize(10).fillColor('#4A5568').text('Certificate of Logistics Service Provider Assessment', 40, 88, {
        align: 'center',
        width: pageW - 80,
    });

    // Gold divider line
    doc.save();
    doc.moveTo(220, 106).lineTo(pageW - 220, 106).lineWidth(1.5).strokeColor(gold).stroke();
    doc.restore();

    // Metadata Info Box
    const boxX = 52;
    const boxY = 118;
    const boxW = pageW - 104;
    const boxH = 56;
    doc.save();
    doc.roundedRect(boxX, boxY, boxW, boxH, 4).fillAndStroke(lightBg, '#D5DFEC');
    doc.restore();

    const renderCertMeta = (y, l1, v1, l2, v2) => {
        doc.fontSize(9.5);
        setBold();
        doc.fillColor(navy).text(l1, boxX + 16, y);
        setRegular();
        doc.fillColor('#1A202C').text(v1 || '-', boxX + 115, y, { width: 250, ellipsis: true });

        setBold();
        doc.fillColor(navy).text(l2, boxX + 385, y);
        setRegular();
        doc.fillColor('#1A202C').text(v2 || '-', boxX + 490, y, { width: 235, ellipsis: true });
    };

    renderCertMeta(boxY + 12, 'LSP Name:', certData.lspName || '-', 'Assessment Date:', certData.assessmentDate || '-');
    renderCertMeta(boxY + 32, 'Issued on:', certData.issuedOn || '-', 'Sub Service:', certData.subService || '-');

    // Core Parameters Table
    const rows = (certData.coreParameters || []).map((cp) => [
        String(cp.sNo),
        cp.coreParameter,
        `${cp.weightage}%`,
        String(cp.score),
        cp.remarks || '-',
    ]);

    rows.push([
        '',
        'Total',
        `${certData.totalWeightage || 0}%`,
        String(certData.totalScore || 0),
        '',
    ]);

    const table = {
        headers: [
            { label: 'S.No.', property: 'sNo', width: 50, align: 'center' },
            { label: 'Core Parameters', property: 'coreParameter', width: 225 },
            { label: 'Weightage', property: 'weightage', width: 175 },
            { label: 'Score', property: 'score', width: 85, align: 'center' },
            { label: 'Remarks', property: 'remarks', width: 202 },
        ],
        rows,
    };

    doc.x = 52;
    doc.y = boxY + boxH + 16;

    await doc.table(table, {
        x: 52,
        prepareHeader: () => {
            setBold();
            doc.fontSize(9).fillColor(royal);
        },
        prepareRow: (row, indexColumn, indexRow) => {
            const isTotalRow = indexRow === rows.length - 1;
            if (isTotalRow) setBold();
            else setRegular();
            doc.fontSize(8.5).fillColor(isTotalRow ? navy : '#2D3748');
        },
    });

    // Bottom Rating Box + Official Seal / Signatory
    const footerY = Math.max(doc.y + 16, 445);

    doc.save();
    doc.roundedRect(52, footerY, 470, 74, 5).fillAndStroke('#F0F4FA', royal);
    doc.restore();

    setBold();
    doc.fontSize(10).fillColor(navy).text('CERTIFIED RATING', 68, footerY + 12);
    doc.fontSize(13).fillColor(royal).text(certData.rating || '-', 68, footerY + 28, { width: 270 });

    if (certData.support) {
        setBold();
        doc.fontSize(8.5).fillColor(navy).text('CSRLSC SUPPORT', 345, footerY + 14, { width: 165 });
        setRegular();
        doc.fontSize(9).fillColor('#2D3748').text(certData.support, 345, footerY + 30, { width: 165 });
    }

    const starCount = Number(certData.starCount) || 0;
    if (starCount > 0) {
        for (let i = 0; i < starCount; i++) {
            drawStar(doc, 76 + i * 20, footerY + 56, 7, 3.2, gold);
        }
        setRegular();
        doc.fontSize(9).fillColor('#4A5568').text(`(${certData.scorePercentage ?? certData.totalScore ?? 0}%)`, 82 + starCount * 20, footerY + 51);
    } else {
        setRegular();
        doc.fontSize(9).fillColor('#4A5568').text(`Score: ${certData.scorePercentage ?? certData.totalScore ?? 0}%`, 68, footerY + 51);
    }

    // Circular seal badge
    const sealX = 605;
    const sealY = footerY + 37;
    doc.save();
    doc.circle(sealX, sealY, 28).lineWidth(2).strokeColor(gold).stroke();
    doc.circle(sealX, sealY, 23).lineWidth(0.8).strokeColor(navy).stroke();
    doc.restore();
    setBold();
    doc.fontSize(7).fillColor(navy).text('CSRLSC', sealX - 20, sealY - 9, { width: 40, align: 'center' });
    doc.fontSize(6.5).fillColor(gold).text('CERTIFIED', sealX - 22, sealY + 1, { width: 44, align: 'center' });

    // Authorized Signatory block
    doc.save();
    doc.moveTo(655, footerY + 46).lineTo(785, footerY + 46).lineWidth(1).strokeColor('#718096').stroke();
    doc.restore();
    setBold();
    doc.fontSize(8.5).fillColor(navy).text('Authorized Signatory', 655, footerY + 51, { width: 130, align: 'center' });
    setRegular();
    doc.fontSize(7.5).fillColor('#718096').text(`Certificate Ref: ${certData.header?.assessmentNo || certData.assessmentNo || '-'}`, 655, footerY + 62, { width: 130, align: 'center' });
};

/**
 * Generate LSP Certificate PDF (single certificate or array of certificates)
 */
assessmentReportService.buildLspCertificatePdf = async (certDataOrList) => {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });

    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) {
        doc.registerFont('Arial', 'C:/Windows/Fonts/arial.ttf');
        doc.font('Arial');
    }
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.registerFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf');
    }

    const certificates = Array.isArray(certDataOrList) ? certDataOrList : [certDataOrList];
    if (certificates.length === 0) {
        doc.fontSize(12).fillColor('#666666').text('No matching certificates found.', 40, 80, { align: 'center' });
    } else {
        for (let i = 0; i < certificates.length; i++) {
            if (i > 0) doc.addPage({ margin: 30, size: 'A4', layout: 'landscape' });
            await renderLspCertificatePage(doc, certificates[i]);
        }
    }

    doc.end();
    return doc;
};

/**
 * Generate Shipper Report PDF
 */
assessmentReportService.buildShipperReportPdf = async (reportData) => {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
    const inputs = reportData.inputs || {};

    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) {
        doc.registerFont('Arial', 'C:/Windows/Fonts/arial.ttf');
        doc.font('Arial');
    }
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.registerFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf');
    }

    // Banner
    doc.rect(30, 30, 782, 30).fill('#1F4E79');
    doc.fillColor('#FFFFFF').fontSize(13);
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.text('SHIPPER REPORT', 30, 39, { align: 'center', width: 782 });

    // Inputs Summary
    const startY = 72;
    doc.fontSize(9);
    const renderLine = (y, label, val) => {
        if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
        doc.fillColor('#1F4E79').text(label, 35, y);
        if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
        doc.fillColor('#333333').text(val || 'All', 120, y, { width: 660 });
    };
    renderLine(startY, 'Service:', inputs.serviceName || 'All');
    renderLine(startY + 14, 'Sub Service:', inputs.subServiceName || 'All');
    renderLine(startY + 28, 'Domain:', inputs.domainName || 'All');

    doc.y = startY + 46;

    // Weightages Table
    const weightRows = (reportData.weightageConfiguration || []).map((w) => [
        String(w.sNo),
        w.coreParameter,
        w.category,
        `${w.weightage}%`,
    ]);
    weightRows.push(['', 'Total', '', `${reportData.totalWeightage || 0}%`]);

    await doc.table({
        headers: [
            { label: 'S.No.', property: 'sNo', width: 55, align: 'center' },
            { label: 'Core Parameters', property: 'coreParameter', width: 320 },
            { label: 'Category', property: 'category', width: 247 },
            { label: 'Weightage (%)', property: 'weightage', width: 160, align: 'center' },
        ],
        rows: weightRows,
    }, {
        prepareHeader: () => {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fontSize(8).fillColor('#548235');
        },
        prepareRow: (row, indexColumn, indexRow) => {
            const isTotal = indexRow === weightRows.length - 1;
            if (isTotal && fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            else if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fontSize(8).fillColor('#333333');
        },
    });

    doc.moveDown(0.8);
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fontSize(9.5).fillColor('#1F4E79').text('List of LSP (Ordered Highest to Lowest Rating)');
    doc.moveDown(0.3);

    await doc.table({
        headers: [
            { label: 'Assessment No', property: 'assessmentNo', width: 90 },
            { label: 'LSP Name', property: 'lsp', width: 120 },
            { label: 'Type', property: 'shipperType', width: 45 },
            { label: 'Service', property: 'service', width: 95 },
            { label: 'Sub Service', property: 'subService', width: 95 },
            { label: 'Domain', property: 'domain', width: 75 },
            { label: 'Date', property: 'assessmentDate', width: 65 },
            { label: 'Score', property: 'score', width: 55, align: 'center' },
            { label: 'Rating', property: 'rating', width: 142 },
        ],
        rows: (reportData.lsps || []).map((lsp) => [
            lsp.assessmentNo || '-',
            lsp.lsp || '-',
            lsp.shipperType || '-',
            lsp.service || '-',
            lsp.subService || '-',
            lsp.domain || '-',
            lsp.assessmentDate || '-',
            String(lsp.score ?? 0),
            lsp.stars ? `${lsp.rating} (${lsp.stars})` : (lsp.rating || '-'),
        ]),
    }, {
        prepareHeader: () => {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fontSize(8).fillColor('#1F4E79');
        },
        prepareRow: () => {
            if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fontSize(8).fillColor('#333333');
        },
    });

    if (reportData.selectedCertificate) {
        const cert = reportData.selectedCertificate;
        doc.moveDown(0.8);
        if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
        doc.fontSize(10).fillColor('#2F5597').text(`Selected LSP Certificate: ${cert.lspName || '-'}`);
        if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
        doc.fontSize(8.5).fillColor('#333333').text(`Assessment Date: ${cert.assessmentDate || '-'} | Issued on: ${cert.issuedOn || '-'} | Sub Service: ${cert.subService || '-'}`);
        doc.moveDown(0.3);

        const certRows = (cert.coreParameters || []).map((cp) => [
            String(cp.sNo),
            cp.coreParameter,
            `${cp.category} (${cp.weightage}%)`,
            String(cp.score),
            cp.remarks || '-',
        ]);
        certRows.push(['', 'Total', `${cert.totalWeightage || 0}%`, String(cert.totalScore || 0), '']);

        await doc.table({
            headers: [
                { label: 'S.No.', property: 'sNo', width: 55, align: 'center' },
                { label: 'Core Parameters', property: 'coreParameter', width: 230 },
                { label: 'Weightage (Show only >0)', property: 'weightage', width: 175 },
                { label: 'Score', property: 'score', width: 90, align: 'center' },
                { label: 'Remarks', property: 'remarks', width: 232 },
            ],
            rows: certRows,
        }, {
            prepareHeader: () => {
                if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
                doc.fontSize(8).fillColor('#2F5597');
            },
            prepareRow: () => {
                if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
                doc.fontSize(8).fillColor('#333333');
            },
        });
    }

    doc.end();
    return doc;
};

/**
 * Stream PDF directly to Express Response
 */
assessmentReportService.streamPdfResponse = async (doc, filename, res) => {
    const cleanFilename = (filename || 'Report').replace(/[^a-zA-Z0-9_\-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}.pdf"`);
    doc.pipe(res);
};

/**
 * Save Workbook to uploads/reports and return relative URL
 */
assessmentReportService.saveExcelReport = async (wb, filename) => {
    const cleanFilename = (filename || 'Report').replace(/[^a-zA-Z0-9_\-]/g, '_');
    const reportsDir = path.resolve(process.cwd(), 'uploads/reports');
    if (!fs.existsSync(reportsDir)) {
        fs.mkdirSync(reportsDir, { recursive: true });
    }
    const fullName = `${cleanFilename}.xlsx`;
    const fullPath = path.join(reportsDir, fullName);
    await wb.xlsx.writeFile(fullPath);
    return `/uploads/reports/${fullName}`;
};

/**
 * Save PDF to uploads/reports and return relative URL
 */
assessmentReportService.savePdfReport = async (doc, filename) => {
    const cleanFilename = (filename || 'Report').replace(/[^a-zA-Z0-9_\-]/g, '_');
    const reportsDir = path.resolve(process.cwd(), 'uploads/reports');
    if (!fs.existsSync(reportsDir)) {
        fs.mkdirSync(reportsDir, { recursive: true });
    }
    const fullName = `${cleanFilename}.pdf`;
    const fullPath = path.join(reportsDir, fullName);
    return new Promise((resolve, reject) => {
        const stream = fs.createWriteStream(fullPath);
        doc.pipe(stream);
        stream.on('finish', () => resolve(`/uploads/reports/${fullName}`));
        stream.on('error', reject);
    });
};

const appendAssessmentSectionToPdf = async (doc, h, details, options = {}) => {
    const {
        isGap = false,
        includeAssessmentNo = false,
        themeColor = isGap ? '#C00000' : '#1F4E79',
    } = options;

    const col1X = 35;
    const col2X = 145;
    const col3X = 430;
    const col4X = 530;
    const rowHeight = 14;

    if (doc.y > 470) {
        doc.addPage();
    }

    if (includeAssessmentNo && h.assessmentNo) {
        if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
        doc.fontSize(10.5).fillColor(themeColor).text(`Assessment No: ${h.assessmentNo}`, col1X, doc.y);
        doc.moveDown(0.3);
    }

    const startY = doc.y;
    const renderMetaItem = (y, l1, v1, l2, v2) => {
        doc.fontSize(9);
        if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
        doc.fillColor(themeColor).text(l1, col1X, y);
        if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
        doc.fillColor('#333333').text(v1 || '-', col2X, y, { width: 270 });

        if (l2) {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fillColor(themeColor).text(l2, col3X, y);
            if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fillColor('#333333').text(v2 !== undefined ? String(v2) : '-', col4X, y, { width: 250 });
        }
    };

    renderMetaItem(startY, 'LSP Name:', h.lspName || '-', 'Demanded By:', h.demandedBy);
    renderMetaItem(startY + rowHeight, 'Assessment Date:', h.assessmentDate, 'Locations:', h.locations);
    renderMetaItem(startY + rowHeight * 2, 'Service:', h.service, 'Domain:', h.domain);
    renderMetaItem(startY + rowHeight * 3, 'Sub Service:', h.subService, 'Overall Score / Max:', `${h.overallScore || 0} / ${h.maxScore || 0}`);

    const table = isGap
        ? {
            headers: [
                { label: 'Service-Subservice', property: 'serviceSubservice', width: 105 },
                { label: 'Domain', property: 'domain', width: 75 },
                { label: 'Overall Group', property: 'overallGroup', width: 90 },
                { label: 'Main Parameter', property: 'mainParameter', width: 105 },
                { label: 'Sub Parameter', property: 'subParameter', width: 147 },
                { label: 'Action Plan', property: 'actionPlan', width: 130 },
                { label: 'Remarks', property: 'remarks', width: 130 },
            ],
            rows: (details || []).map((row) => [
                row.serviceSubservice || '-',
                row.domain || '-',
                row.overallGroup || '-',
                row.mainParameter || '-',
                row.subParameter || '-',
                row.actionPlan || '-',
                row.remarks || '-',
            ]),
        }
        : {
            headers: [
                { label: 'Service-Subservice', property: 'serviceSub', width: 115 },
                { label: 'Domain', property: 'domain', width: 75 },
                { label: 'Overall Group', property: 'overallGroup', width: 85 },
                { label: 'Main Parameter', property: 'mainParam', width: 105 },
                { label: 'Sub Parameter', property: 'subParam', width: 175 },
                { label: 'Rating', property: 'rating', width: 75, align: 'center' },
                { label: 'Assessor Remarks', property: 'assessorRemarks', width: 152 },
            ],
            rows: (details || []).map((row) => [
                row.serviceSub || row.serviceSubservice || '-',
                row.domain || '-',
                row.overallGroup || '-',
                row.mainParam || row.mainParameter || '-',
                row.subParam || row.subParameter || '-',
                (row.stars && row.stars !== '-') ? row.stars : (row.rating !== null && row.rating !== undefined ? String(row.rating) : '-'),
                row.assessorRemarks || '-',
            ]),
        };

    doc.y = startY + rowHeight * 4 + 10;

    await doc.table(table, {
        prepareHeader: () => {
            if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
            doc.fontSize(8).fillColor(themeColor);
        },
        prepareRow: () => {
            if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
            doc.fontSize(8).fillColor('#333333');
        },
    });
};

/**
 * Generate LSP Assessments List Workbook (Excel)
 */
assessmentReportService.buildLspAssessmentListWorkbook = async (listResult, filters = {}, reportTitle = 'LSP ASSESSMENTS REPORT') => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'CSRLSC System';
    wb.created = new Date();

    const isGap = String(reportTitle || '').toUpperCase().includes('GAP');
    const themeHex = isGap ? 'C00000' : '1F4E79';
    const ws = wb.addWorksheet(isGap ? 'LSP Gap Report' : 'LSP Assessment Report');

    // Top Summary Information (Row 1: Title, Row 2: Filters & Totals, Row 3+: Assessment Data)
    const titleRow = ws.addRow([reportTitle]);
    titleRow.height = 30;
    ws.mergeCells('A1:H1');
    const titleCell = ws.getCell('A1');
    titleCell.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: `FF${themeHex}` },
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

    const totalRecords = listResult.data?.totalRecords || listResult.data?.data?.length || 0;
    const generatedOn = formatDate(new Date());
    const summaryRow = ws.addRow([
        'From Date:',
        filters.fromDate || 'All',
        'To Date:',
        filters.toDate || 'All',
        'Total Records:',
        totalRecords,
        'Generated On:',
        generatedOn,
    ]);
    [1, 3, 5, 7].forEach((colIdx) => {
        summaryRow.getCell(colIdx).font = { name: 'Calibri', bold: true, size: 10, color: { argb: `FF${themeHex}` } };
    });
    [2, 4, 6, 8].forEach((colIdx) => {
        summaryRow.getCell(colIdx).font = { name: 'Calibri', size: 10 };
    });

    const rows = listResult.data?.data || [];
    if (rows.length === 0) {
        const emptyRow = ws.addRow(['No matching records found.']);
        emptyRow.font = { italic: true, color: { argb: 'FF666666' } };
    } else {
        rows.forEach((assessmentItem, idx) => {
            if (idx > 0) ws.addRow([]);
            appendAssessmentSectionToWorksheet(ws, assessmentItem, assessmentItem.details || [], {
                isGap,
                includeAssessmentNo: true,
                themeHex,
            });
        });
    }

    autoFitColumns(ws);

    const minWidths = isGap ? [22, 20, 22, 24, 32, 28, 36] : [22, 20, 22, 24, 32, 16, 36];
    minWidths.forEach((minW, idx) => {
        if (ws.getColumn(idx + 1).width < minW) {
            ws.getColumn(idx + 1).width = minW;
        }
    });

    return wb;
};

/**
 * Generate LSP Assessments List PDF
 */
assessmentReportService.buildLspAssessmentListPdf = async (listResult, filters = {}, reportTitle = 'LSP ASSESSMENTS REPORT') => {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });

    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) {
        doc.registerFont('Arial', 'C:/Windows/Fonts/arial.ttf');
        doc.font('Arial');
    }
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.registerFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf');
    }

    const isGap = String(reportTitle || '').toUpperCase().includes('GAP');
    const themeColor = isGap ? '#C00000' : '#1F4E79';

    // Title banner
    doc.rect(30, 30, 782, 30).fill(themeColor);
    doc.fillColor('#FFFFFF').fontSize(13);
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.font('Arial-Bold');
    }
    doc.text(reportTitle, 30, 39, { align: 'center', width: 782 });

    // Top Summary Info
    const startY = 70;
    doc.fontSize(9);
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fillColor(themeColor).text('From Date:', 35, startY);
    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
    doc.fillColor('#333333').text(filters.fromDate || 'All', 95, startY);

    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fillColor(themeColor).text('To Date:', 220, startY);
    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
    doc.fillColor('#333333').text(filters.toDate || 'All', 270, startY);

    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fillColor(themeColor).text('Total Records:', 400, startY);
    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
    doc.fillColor('#333333').text(String(listResult.data?.totalRecords || listResult.data?.data?.length || 0), 475, startY);

    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fillColor(themeColor).text('Generated On:', 560, startY);
    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
    doc.fillColor('#333333').text(formatDate(new Date()), 635, startY);

    doc.y = startY + 22;

    const rows = listResult.data?.data || [];
    if (rows.length === 0) {
        doc.fontSize(10).fillColor('#666666').text('No matching records found.', 35, doc.y);
    } else {
        for (let i = 0; i < rows.length; i++) {
            const assessmentItem = rows[i];
            if (i > 0) doc.moveDown(1);
            await appendAssessmentSectionToPdf(doc, assessmentItem, assessmentItem.details || [], {
                isGap,
                includeAssessmentNo: true,
                themeColor,
            });
        }
    }

    doc.end();
    return doc;
};

module.exports = assessmentReportService;
