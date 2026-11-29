const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit-table');
const ExcelJS = require('exceljs');
const prisma = require('../../../shared/prisma/prisma');
const AppError = require('../../../shared/errors/AppError');
const assessmentRepository = require('./assessment.repository');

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
    { slNo: 6, auditOutput: 'Six Star', minScore: 95, maxScore: 99, scoreRange: '>=95% <99%', stars: '★★★★★★', starCount: 6, rating: 'A++', support: 'Guide to move to next level' },
    { slNo: 7, auditOutput: 'Seven Star', minScore: 99, maxScore: Infinity, scoreRange: '>=100%', stars: '★★★★★★★', starCount: 7, rating: '7 *', support: 'Highest Rating Possible' },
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
    if (p >= 99) {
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

const formatDate = (date) => {
    if (!date) return '-';
    try {
        const d = new Date(date);
        if (isNaN(d.getTime())) return '-';
        return d.toISOString().split('T')[0];
    } catch (_) {
        return '-';
    }
};

const formatCommaSeparated = (list) => {
    if (!Array.isArray(list) || list.length === 0) return '-';
    const unique = Array.from(new Set(list.filter(Boolean).map(s => String(s).trim()))).filter(Boolean);
    return unique.length > 0 ? unique.join(', ') : '-';
};

const assessmentReportService = {};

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

    const lspName = header.assesmentOf?.companyName || header.assesmentOf?.name || header.clientName || 'N/A';
    const demandedBy = header.demandedBy?.companyName || header.demandedBy?.name || 'N/A';
    const assessmentDate = formatDate(header.toBeCompletedBy || header.createdAt);
    const issuedOn = formatDate(header.updateAt || header.createdAt);

    // Aggregate unique Services, SubServices, Domains, Locations from header and parameters
    const services = [header.service?.nameCode || header.service?.serviceCode];
    const subServices = [header.subService?.name || header.subService?.description];
    const domains = [header.domain?.codeValue || header.domain?.description];
    const locations = [header.location?.branchName || header.location?.nameCode || header.geoName];

    const parameters = header.parameters || [];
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
    }

    // Overall Score and Max Score calculations
    let totalScore = 0;
    let totalMaxScore = 0;

    for (const p of parameters) {
        const weightage = (p.weightage !== null && p.weightage !== undefined && !isNaN(p.weightage)) ? Number(p.weightage) : 1;
        const rating = (p.rating !== null && p.rating !== undefined && !isNaN(p.rating)) ? Number(p.rating) : null;

        if (rating !== null) {
            totalScore += rating * weightage;
        }
        totalMaxScore += 10 * weightage;
    }

    const overallScoreRounded = Number(totalScore.toFixed(2));
    const maxScoreRounded = Number(totalMaxScore.toFixed(2));
    const scorePercentage = maxScoreRounded > 0 ? Number(((overallScoreRounded / maxScoreRounded) * 100).toFixed(2)) : 0;
    const ratingInfo = evaluateCsrlscRating(scorePercentage);

    return {
        header: {
            id: header.id,
            assessmentNo: header.assessmentNo,
            lspName,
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
        },
        rawHeader: header,
        parameters,
    };
};

/**
 * 0. List Assessments for Report Generation (filtered by fromDate, toDate, lspId, serviceId, subServiceId)
 */
assessmentReportService.getLspAssessmentList = async (params = {}, user = null) => {
    const { fromDate, toDate, lspId, serviceId, subServiceId, page = 1, limit = 50 } = params;

    const where = {
        deleted: false,
    };

    // Multi-tenant client scoping
    const role = String(user?.role || '').trim().toLowerCase();
    const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user?.isSuperAdmin === true;
    const isClient1000Or1001 = user?.clientId === 1000 || user?.clientId === 1001;

    if (!isSuperAdmin && !isClient1000Or1001 && user?.clientId) {
        where.clientId = Number(user.clientId);
    }

    if (lspId) {
        where.assesmentOfId = lspId;
    }
    if (serviceId) {
        where.serviceId = serviceId;
    }
    if (subServiceId) {
        where.subServiceId = subServiceId;
    }

    // Date range filter on toBeCompletedBy or createdAt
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

        where.OR = [
            { toBeCompletedBy: dateCondition },
            { createdAt: dateCondition },
        ];
    }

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
                assesmentOf: { select: { id: true, companyName: true } },
                demandedBy: { select: { id: true, companyName: true } },
                service: { select: { id: true, serviceCode: true, nameCode: true } },
                subService: { select: { id: true, name: true, description: true } },
                domain: { select: { id: true, codeValue: true, description: true } },
                location: { select: { id: true, branchName: true, nameCode: true } },
                parameters: {
                    select: {
                        id: true,
                        rating: true,
                        weightage: true,
                    },
                },
            },
        }),
    ]);

    const data = headers.map((h) => {
        let totalScore = 0;
        let totalMaxScore = 0;
        for (const p of h.parameters || []) {
            const weightage = (p.weightage !== null && p.weightage !== undefined && !isNaN(p.weightage)) ? Number(p.weightage) : 1;
            const rating = (p.rating !== null && p.rating !== undefined && !isNaN(p.rating)) ? Number(p.rating) : null;
            if (rating !== null) {
                totalScore += rating * weightage;
            }
            totalMaxScore += 10 * weightage;
        }

        const overallScore = Number(totalScore.toFixed(2));
        const maxScore = Number(totalMaxScore.toFixed(2));
        const scorePercentage = maxScore > 0 ? Number(((overallScore / maxScore) * 100).toFixed(2)) : 0;
        const ratingEvaluation = evaluateCsrlscRating(scorePercentage);

        return {
            id: h.id,
            assessmentNo: h.assessmentNo,
            lspName: h.assesmentOf?.companyName || h.assesmentOf?.name || 'N/A',
            demandedBy: h.demandedBy?.companyName || h.demandedBy?.name || 'N/A',
            assessmentDate: formatDate(h.toBeCompletedBy || h.createdAt),
            service: h.service?.nameCode || h.service?.serviceCode || '-',
            subService: h.subService?.name || h.subService?.description || '-',
            domain: h.domain?.codeValue || h.domain?.description || '-',
            locations: h.location?.branchName || h.location?.nameCode || h.geoName || '-',
            overallScore,
            maxScore,
            scorePercentage,
            auditOutput: ratingEvaluation.auditOutput,
            stars: ratingEvaluation.stars,
            starCount: ratingEvaluation.starCount,
            rating: ratingEvaluation.rating,
            support: ratingEvaluation.support,
            status: h.status,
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

    const details = parameters.map((p) => {
        const sName = p.service?.nameCode || p.service?.serviceCode || header.service || '';
        const subName = p.subService?.name || p.subService?.description || header.subService || '';
        const serviceSub = sName && subName ? `${sName} - ${subName}` : (sName || subName || '-');

        const domainName = p.domain?.codeValue || p.domain?.description || header.domain || '-';
        const overallGroup = p.overallGroupingValue?.codeValue || p.overallGroupingValue?.description || '-';
        const mainParam = p.mainParameter?.codeValue || p.mainParameter?.description || '-';
        const subParam = p.subParameter || '-';
        const assessorRemarks = p.remarks || p.ratingRemarks || p.answer || '';

        const numericRating = (p.rating !== null && p.rating !== undefined && !isNaN(p.rating)) ? Number(p.rating) : null;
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
            weightage: p.weightage !== null && p.weightage !== undefined ? Number(p.weightage) : 0,
            assessorRemarks,
            status: p.status || 'Pending',
        };
    });

    return {
        reportTitle: 'LSP Assessment Report',
        header,
        details,
    };
};

/**
 * 2. LSP Gap Report (JSON) - Only parameters where rating < 6
 */
assessmentReportService.getLspGapReport = async (assessmentId, user = null) => {
    const { header, parameters } = await assessmentReportService.getBaseAssessment(assessmentId, user);

    const gapParameters = parameters.filter((p) => {
        const r = p.rating;
        return r !== null && r !== undefined && !isNaN(r) && Number(r) < 6;
    });

    const details = gapParameters.map((p) => {
        const sName = p.service?.nameCode || p.service?.serviceCode || header.service || '';
        const subName = p.subService?.name || p.subService?.description || header.subService || '';
        const serviceSubservice = sName && subName ? `${sName} - ${subName}` : (sName || subName || '-');

        const domainName = p.domain?.codeValue || p.domain?.description || header.domain || '-';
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
            actionPlan: null,
            remarks: p.remarks || '',
            status: p.status || 'Audited',
        };
    });

    return {
        reportTitle: 'LSP Gap Report',
        header,
        details,
        note: 'List down all the parameters where rating is less than 6',
    };
};

/**
 * 3. LSP Certificate (JSON) - Core Parameters Weighted Scores & Rating
 */
assessmentReportService.getLspCertificate = async (assessmentId, user = null, customWeights = {}) => {
    const { header, parameters } = await assessmentReportService.getBaseAssessment(assessmentId, user);

    // Group parameters by the 5 Core Groups
    const groupBuckets = {
        1: { scoreSum: 0, maxScoreSum: 0, count: 0, remarks: [] },
        2: { scoreSum: 0, maxScoreSum: 0, count: 0, remarks: [] },
        3: { scoreSum: 0, maxScoreSum: 0, count: 0, remarks: [] },
        4: { scoreSum: 0, maxScoreSum: 0, count: 0, remarks: [] },
        5: { scoreSum: 0, maxScoreSum: 0, count: 0, remarks: [] },
    };

    for (const p of parameters) {
        const groupStr = p.overallGroupingValue?.codeValue || p.overallGroupingValue?.description || '';
        const matched = matchCoreGroup(groupStr);
        if (!matched) continue;

        const weightage = (p.weightage !== null && p.weightage !== undefined && !isNaN(p.weightage)) ? Number(p.weightage) : 1;
        const rating = (p.rating !== null && p.rating !== undefined && !isNaN(p.rating)) ? Number(p.rating) : null;

        if (rating !== null) {
            groupBuckets[matched.id].scoreSum += rating * weightage;
            groupBuckets[matched.id].maxScoreSum += 10 * weightage;
            groupBuckets[matched.id].count += 1;
            if (p.remarks) groupBuckets[matched.id].remarks.push(p.remarks);
        }
    }

    let totalWeightage = 0;
    let totalScore = 0;

    const coreParameters = CORE_GROUPS.map((cg) => {
        let weight = cg.defaultWeightage;
        if (customWeights && customWeights[cg.id] !== undefined) {
            weight = Number(customWeights[cg.id]) || 0;
        } else if (customWeights && customWeights[cg.category] !== undefined) {
            weight = Number(customWeights[cg.category]) || 0;
        }

        const bucket = groupBuckets[cg.id];
        let ratio = 0;
        if (bucket.maxScoreSum > 0) {
            ratio = bucket.scoreSum / bucket.maxScoreSum;
        }

        const calculatedScore = Number((ratio * weight).toFixed(2));
        totalWeightage += weight;
        totalScore += calculatedScore;

        const uniqueRemarks = Array.from(new Set(bucket.remarks));
        const remarksSummary = uniqueRemarks.length > 0 ? uniqueRemarks.slice(0, 2).join('; ') : '-';

        return {
            sNo: cg.id,
            coreParameter: cg.name,
            category: cg.category,
            weightage: weight,
            score: calculatedScore,
            parametersEvaluated: bucket.count,
            remarks: remarksSummary,
        };
    });

    const totalScoreRounded = Number(totalScore.toFixed(2));
    const ratingLabel = getRatingLabel(totalScoreRounded);

    return {
        title: 'LSP Certificate',
        lspName: header.lspName,
        assessmentDate: header.assessmentDate,
        issuedOn: header.issuedOn,
        subService: header.subService,
        coreParameters,
        totalWeightage,
        totalScore: totalScoreRounded,
        rating: ratingLabel,
        header,
    };
};

/**
 * 4. Shipper Report (JSON) - Ranked List of LSPs based on customizable core parameter weightages
 */
assessmentReportService.getShipperReport = async (filters = {}, user = null) => {
    const {
        serviceId,
        subServiceIds,
        domainIds,
        weightages = {},
    } = filters;

    // Build Prisma where clause
    const where = {
        deleted: false,
    };

    if (serviceId) {
        where.serviceId = serviceId;
    }

    if (Array.isArray(subServiceIds) && subServiceIds.length > 0) {
        where.subServiceId = { in: subServiceIds };
    }

    if (Array.isArray(domainIds) && domainIds.length > 0) {
        where.domainId = { in: domainIds };
    }

    // Multi-tenant client scoping
    if (user) {
        const role = String(user.role || '').trim().toLowerCase();
        const isSuperAdmin = role === 'super admin' || role === 'superadmin' || user.isSuperAdmin === true;
        const isClient1000Or1001 = user.clientId === 1000 || user.clientId === 1001;
        if (!isSuperAdmin && !isClient1000Or1001 && user.clientId) {
            where.clientId = Number(user.clientId);
        }
    }

    // Weightages configuration: defaults: 40, 25, 0, 20, 15
    const parsedWeights = {
        1: weightages.statutoryBharat !== undefined ? Number(weightages.statutoryBharat) : (weightages[1] ?? 40),
        2: weightages.sectorMandatory !== undefined ? Number(weightages.sectorMandatory) : (weightages[2] ?? 25),
        3: weightages.statutoryGlobal !== undefined ? Number(weightages.statutoryGlobal) : (weightages[3] ?? 0),
        4: weightages.sectorPreferred !== undefined ? Number(weightages.sectorPreferred) : (weightages[4] ?? 20),
        5: weightages.clientSpecific !== undefined ? Number(weightages.clientSpecific) : (weightages[5] ?? 15),
    };

    const totalConfiguredWeightage = Object.values(parsedWeights).reduce((a, b) => a + b, 0);

    // Fetch all matching assessments
    const headerModel = assessmentRepository.getHeaderModel(prisma);
    const assessments = await headerModel.findMany({
        where,
        include: {
            assesmentOf: { select: { id: true, companyName: true, cin: true } },
            demandedBy: { select: { id: true, companyName: true } },
            service: { select: { id: true, serviceCode: true, nameCode: true } },
            subService: { select: { id: true, name: true, description: true } },
            domain: { select: { id: true, codeValue: true, description: true } },
            location: { select: { id: true, branchName: true, nameCode: true } },
            parameters: {
                where: { deleted: false },
                include: {
                    overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                    domain: { select: { id: true, codeValue: true, description: true } },
                    service: { select: { id: true, serviceCode: true, nameCode: true } },
                    subService: { select: { id: true, name: true, description: true } },
                },
            },
        },
        orderBy: { createdAt: 'desc' },
    });

    const lspResults = [];

    for (const a of assessments) {
        const lspName = a.assesmentOf?.companyName || 'N/A';
        const serviceName = a.service?.nameCode || a.service?.serviceCode || '-';
        const subServiceName = a.subService?.name || a.subService?.description || '-';
        const domainName = a.domain?.codeValue || a.domain?.description || '-';
        const assessmentDate = formatDate(a.toBeCompletedBy || a.createdAt);

        // Calculate scores across the 5 core groups for this assessment
        const groupBuckets = {
            1: { scoreSum: 0, maxScoreSum: 0 },
            2: { scoreSum: 0, maxScoreSum: 0 },
            3: { scoreSum: 0, maxScoreSum: 0 },
            4: { scoreSum: 0, maxScoreSum: 0 },
            5: { scoreSum: 0, maxScoreSum: 0 },
        };

        const params = a.parameters || [];
        for (const p of params) {
            const groupStr = p.overallGroupingValue?.codeValue || p.overallGroupingValue?.description || '';
            const matched = matchCoreGroup(groupStr);
            if (!matched) continue;

            const weightage = (p.weightage !== null && p.weightage !== undefined && !isNaN(p.weightage)) ? Number(p.weightage) : 1;
            const rating = (p.rating !== null && p.rating !== undefined && !isNaN(p.rating)) ? Number(p.rating) : null;

            if (rating !== null) {
                groupBuckets[matched.id].scoreSum += rating * weightage;
                groupBuckets[matched.id].maxScoreSum += 10 * weightage;
            }
        }

        let assessmentTotalScore = 0;
        for (let i = 1; i <= 5; i++) {
            const w = parsedWeights[i] || 0;
            const bucket = groupBuckets[i];
            if (bucket.maxScoreSum > 0) {
                const ratio = bucket.scoreSum / bucket.maxScoreSum;
                assessmentTotalScore += ratio * w;
            }
        }

        const scoreRounded = Number(assessmentTotalScore.toFixed(2));
        const ratingLabel = getRatingLabel(scoreRounded);

        lspResults.push({
            assessmentId: a.id,
            assessmentNo: a.assessmentNo,
            lsp: lspName,
            service: serviceName,
            subService: subServiceName,
            domain: domainName,
            assessmentDate,
            score: scoreRounded,
            rating: ratingLabel,
            status: a.status,
        });
    }

    // Order by highest to lowest rating/score
    lspResults.sort((x, y) => y.score - x.score);

    const weightageTable = CORE_GROUPS.map((cg) => ({
        sNo: cg.id,
        coreParameter: cg.name,
        category: cg.category,
        weightage: parsedWeights[cg.id],
    }));

    return {
        inputs: {
            serviceId: serviceId || null,
            subServiceIds: subServiceIds || [],
            domainIds: domainIds || [],
        },
        weightageConfiguration: weightageTable,
        totalWeightage: totalConfiguredWeightage,
        lsps: lspResults,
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

/**
 * Generate LSP Assessment Report Workbook
 */
assessmentReportService.buildLspAssessmentReportWorkbook = async (reportData) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'CSRLSC System';
    wb.created = new Date();

    const ws = wb.addWorksheet('LSP Assessment Report');
    const h = reportData.header || {};

    // 1. Report Title (Clean banner merged across columns A1:G1)
    const titleRow = ws.addRow(['LSP ASSESSMENT REPORT']);
    titleRow.height = 30;
    ws.mergeCells('A1:G1');
    const titleCell = ws.getCell('A1');
    titleCell.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1F4E79' }, // Navy
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.addRow([]); // Blank spacer

    // 2. Metadata Block - Shifted to Column A (Field Label in Col A, Value in Col B, etc.)
    const addMetaRow = (label, value, label2 = null, value2 = null) => {
        const row = ws.addRow(label2 ? [label, value, label2, value2] : [label, value]);
        row.getCell(1).font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF1F4E79' } };
        row.getCell(2).font = { name: 'Calibri', size: 10 };
        if (label2) {
            row.getCell(3).font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF1F4E79' } };
            row.getCell(4).font = { name: 'Calibri', size: 10 };
        }
        return row;
    };

    addMetaRow('LSP Name', h.lspName || '-');
    addMetaRow('Assessment Date', h.assessmentDate || '-');
    addMetaRow('Service', h.service || '-');
    addMetaRow('Sub Service', h.subService || '-');
    addMetaRow('Domain', h.domain || '-');
    addMetaRow('Locations', h.locations || '-');
    addMetaRow('Demanded By', h.demandedBy || '-');
    addMetaRow('Overall Score', h.overallScore || 0, 'Max Score', h.maxScore || 0);

    ws.addRow([]); // Blank spacer (no "Details:" label)

    // 3. Table Header starting directly at Column A
    const tableHeader = ws.addRow([
        'Service-Sub',
        'Domain',
        'Overall Group',
        'Main Param',
        'Sub Param',
        'Rating',
        'Assessor Remarks',
    ]);
    tableHeader.height = 24;
    applyHeaderStyling(tableHeader);

    // 4. Table Rows
    (reportData.details || []).forEach((row, idx) => {
        const ratingDisplay = (row.stars && row.stars !== '-')
            ? row.stars
            : (row.rating !== null && row.rating !== undefined ? row.rating : '-');

        const r = ws.addRow([
            row.serviceSub || row.serviceSubservice || '-',
            row.domain || '-',
            row.overallGroup || '-',
            row.mainParam || row.mainParameter || '-',
            row.subParam || row.subParameter || '-',
            ratingDisplay,
            row.assessorRemarks || '',
        ]);

        r.getCell(6).alignment = { vertical: 'middle', horizontal: 'center' };
        applyDataRowStyling(r, idx % 2 === 1);
    });

    autoFitColumns(ws);

    if (ws.getColumn(1).width < 22) ws.getColumn(1).width = 22;
    if (ws.getColumn(2).width < 20) ws.getColumn(2).width = 20;
    if (ws.getColumn(3).width < 22) ws.getColumn(3).width = 22;
    if (ws.getColumn(4).width < 24) ws.getColumn(4).width = 24;
    if (ws.getColumn(5).width < 32) ws.getColumn(5).width = 32;
    if (ws.getColumn(6).width < 16) ws.getColumn(6).width = 16;
    if (ws.getColumn(7).width < 36) ws.getColumn(7).width = 36;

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
    const h = reportData.header || {};

    // Header metadata block
    ws.addRow(['Report Title', 'LSP Gap Report']);
    ws.addRow(['Header', 'LSP Name', h.lspName || '-']);
    ws.addRow(['', 'Assessment Date', h.assessmentDate || '-']);
    ws.addRow(['', 'Service', h.service || '-']);
    ws.addRow(['', 'Sub Service', h.subService || '-']);
    ws.addRow(['', 'Domain', h.domain || '-']);
    ws.addRow(['', 'Locations', h.locations || '-']);
    ws.addRow(['', 'Demanded By', h.demandedBy || '-']);
    ws.addRow(['', 'Overall Score', h.overallScore || 0, 'Max Score', h.maxScore || 0]);
    ws.addRow(['Details:']);

    // Table header
    const tableHeader = ws.addRow([
        'Service-Subservice',
        'Domain',
        'Overall Group',
        'Main Parameter',
        'Sub Parameter',
        'Action Plan',
        'Remarks',
    ]);
    applyHeaderStyling(tableHeader, 'C00000'); // Maroon/Red theme for Gap Report

    // Table rows
    (reportData.details || []).forEach((row, idx) => {
        const r = ws.addRow([
            row.serviceSubservice,
            row.domain,
            row.overallGroup,
            row.mainParameter,
            row.subParameter,
            row.actionPlan || '-',
            row.remarks,
        ]);
        applyDataRowStyling(r, idx % 2 === 1);
    });

    ws.addRow([]);
    const noteRow = ws.addRow(['Note:', reportData.note || 'List down all the parameters where rating is less than 6']);
    noteRow.font = { italic: true, bold: true, color: { argb: 'FF808080' } };

    autoFitColumns(ws);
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

    ws.addRow(['Title', 'LSP Certificate']);
    ws.addRow([]);
    ws.addRow(['', 'LSP Name:', certData.lspName || '-']);
    ws.addRow(['', 'Assessment Date:', certData.assessmentDate || '-']);
    ws.addRow(['', 'Issued on:', certData.issuedOn || '-']);
    ws.addRow(['', 'Sub Service:', certData.subService || '-']);

    const tableHeader = ws.addRow([
        '',
        'S.No.',
        'Core Parameters',
        'Category / Weightage',
        'Score',
        'Remarks',
    ]);
    applyHeaderStyling(tableHeader, '2F5597');

    (certData.coreParameters || []).forEach((cp, idx) => {
        const r = ws.addRow([
            '',
            cp.sNo,
            cp.coreParameter,
            `${cp.category} (${cp.weightage}%)`,
            cp.score,
            cp.remarks,
        ]);
        applyDataRowStyling(r, idx % 2 === 1);
    });

    const totalRow = ws.addRow([
        '',
        '',
        'Total',
        certData.totalWeightage,
        certData.totalScore,
        '',
    ]);
    totalRow.font = { bold: true };
    totalRow.eachCell((c) => {
        c.border = { top: { style: 'thin' }, bottom: { style: 'double' } };
    });

    const ratingRow = ws.addRow([
        '',
        '',
        'Rating',
        '',
        certData.rating,
        '',
    ]);
    ratingRow.font = { bold: true, size: 12, color: { argb: 'FF1F4E79' } };

    autoFitColumns(ws);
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

    ws.addRow(['', 'Inputs:', 'Service Filter']);
    ws.addRow(['', '', 'Sub Service Filter']);
    ws.addRow(['', '', 'Domain Filter']);

    const weightHeader = ws.addRow([
        '',
        'S.No.',
        'Core Parameters',
        'Configured Weightage (%)',
    ]);
    applyHeaderStyling(weightHeader, '548235'); // Greenish header for shipper inputs

    (reportData.weightageConfiguration || []).forEach((w, idx) => {
        const r = ws.addRow([
            '',
            w.sNo,
            w.coreParameter,
            w.weightage,
        ]);
        applyDataRowStyling(r, idx % 2 === 1);
    });

    const totalWeightRow = ws.addRow([
        '',
        '',
        'Total',
        reportData.totalWeightage,
    ]);
    totalWeightRow.font = { bold: true };

    ws.addRow([]);
    const dispRow = ws.addRow(['', 'Display:', 'List of LSP ordered highest to lowest Rating']);
    dispRow.font = { bold: true };

    const lspHeader = ws.addRow([
        'Assessment No',
        'LSP Name',
        'Service',
        'Sub Service',
        'Domain',
        'Assessment Date',
        'Score',
        'Rating',
    ]);
    applyHeaderStyling(lspHeader, '1F4E79');

    (reportData.lsps || []).forEach((lsp, idx) => {
        const r = ws.addRow([
            lsp.assessmentNo,
            lsp.lsp,
            lsp.service,
            lsp.subService,
            lsp.domain,
            lsp.assessmentDate,
            lsp.score,
            lsp.rating,
        ]);
        applyDataRowStyling(r, idx % 2 === 1);
    });

    autoFitColumns(ws);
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

    renderMetaItem(startY, 'LSP Name:', h.lspName, 'Demanded By:', h.demandedBy);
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

/**
 * Generate LSP Assessments List Workbook (Excel)
 */
assessmentReportService.buildLspAssessmentListWorkbook = async (listResult, filters = {}) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'CSRLSC System';
    wb.created = new Date();

    const ws = wb.addWorksheet('Assessments List');

    // Title Banner
    const titleRow = ws.addRow(['LSP ASSESSMENTS REPORT']);
    titleRow.height = 28;
    ws.mergeCells('A1:L1');
    const titleCell = ws.getCell('A1');
    titleCell.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1F4E79' },
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.addRow([]); // Blank spacer

    // Filters row
    const addFilterRow = (l1, v1, l2, v2) => {
        const row = ws.addRow([l1, v1, '', l2, v2]);
        row.getCell(1).font = { bold: true, color: { argb: 'FF1F4E79' } };
        if (l2) row.getCell(4).font = { bold: true, color: { argb: 'FF1F4E79' } };
    };

    addFilterRow('From Date:', filters.fromDate || 'All', 'To Date:', filters.toDate || 'All');
    addFilterRow('Total Records:', listResult.data?.totalRecords || listResult.data?.data?.length || 0, 'Generated On:', new Date().toISOString().split('T')[0]);

    ws.addRow([]); // Spacer

    // Table Header
    const headerRow = ws.addRow([
        'Assessment No',
        'LSP Name',
        'Demanded By',
        'Assessment Date',
        'Service',
        'Sub Service',
        'Domain',
        'Locations',
        'Overall Score',
        'Max Score',
        'Rating',
        'Status',
    ]);
    applyHeaderStyling(headerRow, '1F4E79');

    const rows = listResult.data?.data || [];
    rows.forEach((r, idx) => {
        const ratingVal = r.stars && r.stars !== '-' ? r.stars : (r.rating || '-');
        const dataRow = ws.addRow([
            r.assessmentNo || '-',
            r.lspName || '-',
            r.demandedBy || '-',
            r.assessmentDate || '-',
            r.service || '-',
            r.subService || '-',
            r.domain || '-',
            r.locations || '-',
            r.overallScore !== undefined ? r.overallScore : 0,
            r.maxScore !== undefined ? r.maxScore : 0,
            ratingVal,
            r.status || '-',
        ]);
        applyDataRowStyling(dataRow, idx % 2 === 1);
        dataRow.getCell(11).alignment = { horizontal: 'center', vertical: 'middle' };
    });

    autoFitColumns(ws);
    return wb;
};

/**
 * Generate LSP Assessments List PDF
 */
assessmentReportService.buildLspAssessmentListPdf = async (listResult, filters = {}) => {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });

    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) {
        doc.registerFont('Arial', 'C:/Windows/Fonts/arial.ttf');
        doc.font('Arial');
    }
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) {
        doc.registerFont('Arial-Bold', 'C:/Windows/Fonts/arialbd.ttf');
    }

    // Title banner
    doc.rect(30, 30, 782, 30).fill('#1F4E79');
    doc.fillColor('#FFFFFF').fontSize(13);
    if (doc._font && doc._font.name === 'Arial-Bold') {
        doc.font('Arial-Bold');
    }
    doc.text('LSP ASSESSMENTS REPORT', 30, 39, { align: 'center', width: 782 });

    // Filter meta
    const startY = 70;
    doc.fontSize(9);
    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fillColor('#1F4E79').text('From Date:', 35, startY);
    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
    doc.fillColor('#333333').text(filters.fromDate || 'All', 95, startY);

    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fillColor('#1F4E79').text('To Date:', 220, startY);
    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
    doc.fillColor('#333333').text(filters.toDate || 'All', 270, startY);

    if (fs.existsSync('C:/Windows/Fonts/arialbd.ttf')) doc.font('Arial-Bold');
    doc.fillColor('#1F4E79').text('Total Records:', 400, startY);
    if (fs.existsSync('C:/Windows/Fonts/arial.ttf')) doc.font('Arial');
    doc.fillColor('#333333').text(String(listResult.data?.totalRecords || listResult.data?.data?.length || 0), 475, startY);

    const rows = listResult.data?.data || [];
    const table = {
        headers: [
            { label: 'Assessment No', property: 'assessmentNo', width: 85 },
            { label: 'LSP Name', property: 'lspName', width: 110 },
            { label: 'Demanded By', property: 'demandedBy', width: 95 },
            { label: 'Date', property: 'assessmentDate', width: 55 },
            { label: 'Service', property: 'service', width: 85 },
            { label: 'Sub Service', property: 'subService', width: 85 },
            { label: 'Domain', property: 'domain', width: 70 },
            { label: 'Score', property: 'score', width: 55, align: 'center' },
            { label: 'Rating', property: 'rating', width: 80, align: 'center' },
            { label: 'Status', property: 'status', width: 62 },
        ],
        rows: rows.map((r) => [
            r.assessmentNo || '-',
            r.lspName || '-',
            r.demandedBy || '-',
            r.assessmentDate || '-',
            r.service || '-',
            r.subService || '-',
            r.domain || '-',
            `${r.overallScore || 0}/${r.maxScore || 0}`,
            (r.stars && r.stars !== '-') ? r.stars : (r.rating || '-'),
            r.status || '-',
        ]),
    };

    doc.y = startY + 20;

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

module.exports = assessmentReportService;
