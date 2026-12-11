'use strict';

const prisma = require('../../../shared/prisma/prisma');
const AppError = require('../../../shared/errors/AppError');

function getHeaderModel(client) {
    const db = client || prisma;
    const model = db.ASM_Assessment_Header || db.aSM_Assessment_Header;
    if (!model) {
        throw AppError.internal('ASM_Assessment_Header model delegate not found in Prisma Client. Please run prisma generate.');
    }
    return model;
}

function getParameterModel(client) {
    const db = client || prisma;
    const model = db.ASM_Assessment_Parameter || db.aSM_Assessment_Parameter;
    if (!model) {
        throw AppError.internal('ASM_Assessment_Parameter model delegate not found in Prisma Client. Please run prisma generate.');
    }
    return model;
}

function getAuditorModel(client) {
    const db = client || prisma;
    return db.ASM_Assessment_Auditor || db.aSM_Assessment_Auditor || null;
}

const resolveSingleDocumentUrl = (doc, baseUrl = '') => {
    if (!doc || typeof doc !== 'string') return null;
    let cleanDoc = decodeURIComponent(doc.trim()).replace(/\\/g, '/');
    if (!cleanDoc) return null;

    const internalUploadMatch = cleanDoc.match(/(?:^https?:\/\/[^\/]+(?:\/[^\/]+)*\/|\/?)(uploads\/.+)$/i);
    if (internalUploadMatch) {
        cleanDoc = internalUploadMatch[1];
    } else if (/^https?:\/\//i.test(cleanDoc)) {
        return cleanDoc;
    }

    let normalized = cleanDoc;
    if (normalized.startsWith('/')) {
        normalized = normalized.slice(1);
    }

    if (!normalized.startsWith('uploads/')) {
        if (normalized.startsWith('documents/')) {
            normalized = `uploads/${normalized}`;
        } else {
            normalized = `uploads/documents/${normalized}`;
        }
    }

    const parts = normalized.split('/');
    const encodedParts = parts.map((part) => encodeURIComponent(part));
    const encodedNormalized = encodedParts.join('/');

    return encodedNormalized;
};

const resolveDocumentUrls = (doc, baseUrl = '') => {
    if (!doc) return { primary: null, list: [] };
    let rawList = [];
    if (Array.isArray(doc)) {
        rawList = doc;
    } else if (typeof doc === 'string') {
        const trimmed = doc.trim();
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) rawList = parsed;
                else rawList = [trimmed];
            } catch (_) {
                const inner = trimmed.slice(1, -1).trim();
                if (inner) {
                    rawList = inner.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
                } else {
                    rawList = [];
                }
            }
        } else {
            rawList = [trimmed];
        }
    }

    // Filter out bare client filenames if any real upload path exists in the list
    const hasRealPath = rawList.some(item => typeof item === 'string' && (item.includes('uploads/') || /^https?:\/\//i.test(item)));
    if (hasRealPath) {
        rawList = rawList.filter(item => typeof item === 'string' && (item.includes('uploads/') || /^https?:\/\//i.test(item)));
    }

    const list = Array.from(new Set(rawList.map((item) => resolveSingleDocumentUrl(item, baseUrl)).filter(Boolean)));
    return {
        primary: list[0] || null,
        list,
    };
};

const resolveDocumentUrl = (doc, baseUrl = '') => {
    return resolveDocumentUrls(doc, baseUrl).primary;
};

const assessmentRepository = {};

assessmentRepository.getHeaderModel = getHeaderModel;
assessmentRepository.getParameterModel = getParameterModel;
assessmentRepository.getAuditorModel = getAuditorModel;
assessmentRepository.resolveDocumentUrl = resolveDocumentUrl;
assessmentRepository.resolveDocumentUrls = resolveDocumentUrls;

/**
 * Creates assessment header and parameter rows in transaction
 */
assessmentRepository.createAssessment = async (tx, headerData, parameterRows = []) => {
    const headerModel = getHeaderModel(tx);
    const parameterModel = getParameterModel(tx);

    const { geoTypeId, materialGroupId, materialId, geoName, productId, ...prismaHeaderData } = headerData;

    const createdHeader = await headerModel.create({
        data: prismaHeaderData,
    });

    if (geoTypeId || materialGroupId || materialId || geoName) {
        await (tx.$executeRawUnsafe ? tx : prisma).$executeRawUnsafe(
            `UPDATE "ASM_Assessment_Header" 
             SET "geoTypeId" = $1, "materialGroupId" = $2, "materialId" = $3, "geoName" = $4 
             WHERE "id" = $5`,
            geoTypeId || null,
            materialGroupId || null,
            materialId || null,
            geoName || null,
            createdHeader.id
        );
        createdHeader.geoTypeId = geoTypeId || null;
        createdHeader.materialGroupId = materialGroupId || null;
        createdHeader.materialId = materialId || null;
        createdHeader.geoName = geoName || null;
    }

    delete createdHeader.productId;
    delete createdHeader.product;

    let createdParameters = [];
    if (parameterRows && parameterRows.length > 0) {
        const rowsWithHeaderId = parameterRows.map(row => ({
            ...row,
            assessmentId: createdHeader.id,
        }));

        if (typeof parameterModel.createMany === 'function') {
            await parameterModel.createMany({
                data: rowsWithHeaderId,
            });
            createdParameters = await parameterModel.findMany({
                where: { assessmentId: createdHeader.id, deleted: false },
                orderBy: { createdAt: 'asc' },
            });
        } else {
            for (const row of rowsWithHeaderId) {
                const created = await parameterModel.create({ data: row });
                createdParameters.push(created);
            }
        }
    }

    return {
        ...createdHeader,
        parameters: createdParameters,
    };
};

/**
 * Finds assessment header by ID
 */
assessmentRepository.findHeaderById = async (db, id) => {
    const headerModel = getHeaderModel(db);
    return await headerModel.findFirst({
        where: { id, deleted: false },
        include: {
            auditors: {
                where: { deleted: false },
                select: { auditorId: true },
            },
        },
    });
};

/**
 * Finds full assessment with related master models and parameters
 */
assessmentRepository.findById = async (db, id, baseUrl = '') => {
    const headerModel = getHeaderModel(db);
    const header = await headerModel.findFirst({
        where: { id, deleted: false },
        include: {
            service: {
                select: { id: true, serviceCode: true, nameCode: true },
            },
            subService: {
                select: { id: true, name: true, description: true },
            },
            demandedBy: {
                select: { id: true, companyName: true, cin: true, address: true },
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
                select: { id: true, codeType: true, codeValue: true, description: true },
            },
            location: {
                select: { id: true, nameCode: true, branchName: true, branchCode: true },
            },
            auditor: {
                select: { id: true, name: true, email: true, mobile: true, role: true },
            },
            parameters: {
                where: { deleted: false },
                orderBy: { createdAt: 'asc' },
                include: {
                    mainParameter: { select: { id: true, codeValue: true, description: true } },
                    parameterType: { select: { id: true, codeValue: true, description: true } },
                    domain: { select: { id: true, codeValue: true, description: true } },
                    apiSource: { select: { id: true, codeValue: true, description: true } },
                    country: { select: { id: true, name: true, nameCode: true } },
                    state: { select: { id: true, name: true, nameCode: true } },
                    responseType: { select: { id: true, codeValue: true, description: true } },
                    service: { select: { id: true, nameCode: true, serviceCode: true } },
                    subService: { select: { id: true, name: true, description: true } },
                    source: { select: { id: true, codeValue: true, description: true } },
                    overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                    parameter: {
                        select: {
                            overallGroupingValueId: true,
                            overallGroupingValue: { select: { id: true, codeValue: true, description: true } },
                        },
                    },
                    specialCommodityValue: { select: { id: true, codeValue: true, description: true } },
                    productCategory: { select: { id: true, codeValue: true, description: true } },
                },
            },
        },
    });

    if (header) {
        try {
            const rawHeader = await (db.$queryRawUnsafe ? db : prisma).$queryRawUnsafe(
                `SELECT "geoTypeId", "materialGroupId", "materialId", "geoName" FROM "ASM_Assessment_Header" WHERE id = $1 LIMIT 1`,
                id
            );
            if (rawHeader[0]) {
                header.geoTypeId = rawHeader[0].geoTypeId || null;
                header.materialGroupId = rawHeader[0].materialGroupId || null;
                header.materialId = rawHeader[0].materialId || null;
                header.geoName = rawHeader[0].geoName || null;
            }
        } catch (_) {}

        if (header.geoTypeId && !header.geoType) {
            try {
                const geoTypeRow = await (db.$queryRawUnsafe ? db : prisma).$queryRawUnsafe(
                    `SELECT id, "codeType", "codeValue", description FROM "MST_GBL_GeneralCode" WHERE id = $1 LIMIT 1`,
                    header.geoTypeId
                );
                if (geoTypeRow[0]) {
                    header.geoType = {
                        id: geoTypeRow[0].id,
                        codeType: geoTypeRow[0].codeType,
                        codeValue: geoTypeRow[0].codeValue,
                        description: geoTypeRow[0].description,
                    };
                }
            } catch (_) {}
        }

        if (header.materialGroupId && !header.materialGroup) {
            try {
                const matGroupRow = await (db.$queryRawUnsafe ? db : prisma).$queryRawUnsafe(
                    `SELECT id, "codeType", "codeValue", description FROM "MST_GBL_GeneralCode" WHERE id = $1 LIMIT 1`,
                    header.materialGroupId
                );
                if (matGroupRow[0]) {
                    header.materialGroup = {
                        id: matGroupRow[0].id,
                        codeType: matGroupRow[0].codeType,
                        codeValue: matGroupRow[0].codeValue,
                        description: matGroupRow[0].description,
                    };
                }
            } catch (_) {}
        }

        if (header.materialId && !header.material) {
            try {
                const matRow = await (db.$queryRawUnsafe ? db : prisma).$queryRawUnsafe(
                    `SELECT id, "materialCode", "materialName", "nameCode" FROM "MST_OPS_Material" WHERE id = $1 LIMIT 1`,
                    header.materialId
                );
                if (matRow[0]) {
                    header.material = {
                        id: matRow[0].id,
                        materialCode: matRow[0].materialCode,
                        materialName: matRow[0].materialName,
                        nameCode: matRow[0].nameCode,
                    };
                }
            } catch (_) {}
        }

        if (!header.geoType) header.geoType = null;
        if (!header.materialGroup) header.materialGroup = null;
        if (!header.material) header.material = null;

        if (header.location) {
            if (!header.location.nameCode) {
                header.location.nameCode = header.location.branchName && header.location.branchCode
                    ? `${header.location.branchName} (${header.location.branchCode})`
                    : (header.location.branchName || header.location.branchCode || null);
            }
        } else if (header.locationId) {
            try {
                const branchRows = await (db.$queryRawUnsafe ? db : prisma).$queryRawUnsafe(
                    `SELECT id, "nameCode", "branchName", "branchCode" FROM "MST_ADM_Branch" WHERE id = $1 LIMIT 1`,
                    header.locationId
                );
                if (branchRows[0]) {
                    header.location = {
                        id: branchRows[0].id,
                        nameCode: branchRows[0].nameCode || `${branchRows[0].branchName} (${branchRows[0].branchCode})`,
                        branchName: branchRows[0].branchName,
                        branchCode: branchRows[0].branchCode,
                    };
                }
            } catch (_) {}
        }

        header.product = (header.material || header.materialGroupId) ? {
            id: header.material?.id || null,
            nameCode: header.material?.nameCode || null,
            materialGroupId: header.materialGroupId || null,
            materialGroup: header.materialGroup ? {
                id: header.materialGroup.id,
                codeValue: header.materialGroup.codeValue,
            } : null,
        } : null;

        delete header.productId;

        if (Array.isArray(header.parameters)) {
            await enrichParameterExtendedFields(header.parameters, db);
            header.parameters = header.parameters.map((p) => {
                const docRes = resolveDocumentUrls(p.document, baseUrl);
                const { documentUrl, documentPath, documentUrls, document, selfRemark, ...restParam } = p;
                return {
                    ...restParam,
                    selfRating: p.selfRating ?? null,
                    selfRemarks: p.selfRemarks ?? null,
                    actionPlan: p.actionPlan ?? null,
                    answer: p.answer !== undefined ? p.answer : (p.remarks || null),
                    documents: docRes.list,
                };
            });
        }

        const auditorModel = getAuditorModel(db);
        if (auditorModel) {
            const mappings = await auditorModel.findMany({
                where: { assessmentId: id, deleted: false },
                include: {
                    auditor: { select: { id: true, name: true, email: true, mobile: true, role: true } },
                },
            });
            header.auditors = mappings.map((m) => {
                const audObj = {
                    ...m.auditor,
                    nameCode: m.auditor?.nameCode || m.auditor?.name || null,
                    remarks: m.remarks,
                    assignedAt: m.createdAt,
                };
                return {
                    ...audObj,
                    auditorId: m.auditorId,
                    auditor: audObj,
                };
            });
            header.auditorIds = mappings.map((m) => m.auditorId);
        } else {
            header.auditorIds = header.auditorId ? [header.auditorId] : [];
            const directAud = header.auditor ? {
                ...header.auditor,
                nameCode: header.auditor?.nameCode || header.auditor?.name || null,
            } : null;
            header.auditors = directAud ? [{ ...directAud, auditor: directAud }] : [];
        }
    }

    return header;
};

/**
 * Search assessments with filtering and pagination
 */
assessmentRepository.searchAssessments = async (db, { where = {}, page = 1, limit = 20, sortField = 'createdAt', sortOrder = 'desc' }) => {
    const headerModel = getHeaderModel(db);
    const take = Number(limit) || 20;
    const skip = ((Number(page) || 1) - 1) * take;

    const baseWhere = {
        deleted: false,
        ...where,
    };

    const [totalRecords, records] = await Promise.all([
        headerModel.count({ where: baseWhere }),
        headerModel.findMany({
            where: baseWhere,
            skip,
            take,
            orderBy: { [sortField]: sortOrder },
            include: {
                service: { select: { id: true, serviceCode: true, nameCode: true } },
                subService: { select: { id: true, name: true } },
                demandedBy: { select: { id: true, companyName: true } },
                assesmentOf: { select: { id: true, companyName: true } },
                domain: { select: { id: true, codeValue: true } },
                location: { select: { id: true, nameCode: true, branchName: true, branchCode: true } },
                auditor: { select: { id: true, name: true, email: true } },
                _count: {
                    select: { parameters: true },
                },
            },
        }),
    ]);

    if (records.length > 0) {
        await assessmentRepository.enrichAssessmentRecords(records, db);
    }

    return {
        totalRecords,
        page: Number(page) || 1,
        limit: take,
        totalPages: Math.ceil(totalRecords / take),
        records,
    };
};

/**
 * Enriches assessment parameter rows with selfRating, selfRemarks, and actionPlan via raw SQL
 * so values are returned even before Prisma Client regeneration.
 */
async function enrichParameterExtendedFields(parameters, client) {
    if (!Array.isArray(parameters) || parameters.length === 0) return parameters;
    const paramIds = [...new Set(parameters.map((p) => p?.id).filter(Boolean))];
    if (paramIds.length === 0) return parameters;

    const db = client || prisma;
    try {
        const rows = await (db.$queryRawUnsafe ? db : prisma).$queryRawUnsafe(
            `SELECT id, "selfRating", "selfRemarks", "actionPlan" FROM "ASM_Assessment_Parameter" WHERE id = ANY($1::text[])`,
            paramIds
        );
        const extraMap = new Map(rows.map((row) => [row.id, row]));
        for (const p of parameters) {
            if (!p) continue;
            const extraRow = extraMap.get(p.id);
            p.selfRating = extraRow?.selfRating ?? p.selfRating ?? null;
            p.selfRemarks = extraRow?.selfRemarks ?? p.selfRemarks ?? null;
            p.actionPlan = extraRow?.actionPlan ?? p.actionPlan ?? null;
        }
    } catch (_) {}

    return parameters;
}

/**
 * Enriches assessment records with geoType, materialGroup, material, and geoName
 */
assessmentRepository.enrichAssessmentRecords = async (records, client) => {
    if (!Array.isArray(records) || records.length === 0) return records;
    const assessmentIds = records.map((r) => r.id).filter(Boolean);
    if (assessmentIds.length === 0) return records;

    const db = client || prisma;
    try {
        const rows = await (db.$queryRawUnsafe ? db : prisma).$queryRawUnsafe(
            `SELECT h.id, 
                    h."geoTypeId", g."codeType" AS "geo_codeType", g."codeValue" AS "geo_codeValue", g.description AS "geo_description",
                    h."materialGroupId", mg."codeType" AS "mg_codeType", mg."codeValue" AS "mg_codeValue", mg.description AS "mg_description",
                    h."materialId", m."materialCode", m."materialName", m."nameCode",
                    h."geoName"
             FROM "ASM_Assessment_Header" h
             LEFT JOIN "MST_GBL_GeneralCode" g ON g.id = h."geoTypeId"
             LEFT JOIN "MST_GBL_GeneralCode" mg ON mg.id = h."materialGroupId"
             LEFT JOIN "MST_OPS_Material" m ON m.id = h."materialId"
             WHERE h.id = ANY($1::text[])`,
            assessmentIds
        );
        const dataMap = new Map();
        for (const row of rows) {
            dataMap.set(row.id, {
                geoTypeId: row.geoTypeId || null,
                geoType: row.geo_codeValue ? {
                    id: row.geoTypeId,
                    codeType: row.geo_codeType,
                    codeValue: row.geo_codeValue,
                    description: row.geo_description,
                } : null,
                materialGroupId: row.materialGroupId || null,
                materialGroup: row.mg_codeValue ? {
                    id: row.materialGroupId,
                    codeType: row.mg_codeType,
                    codeValue: row.mg_codeValue,
                    description: row.mg_description,
                } : null,
                materialId: row.materialId || null,
                material: row.materialName ? {
                    id: row.materialId,
                    materialCode: row.materialCode,
                    materialName: row.materialName,
                    nameCode: row.nameCode,
                } : null,
                geoName: row.geoName || null,
            });
        }
        for (const r of records) {
            const extra = dataMap.get(r.id);
            if (extra) {
                r.geoTypeId = extra.geoTypeId;
                r.geoType = extra.geoType;
                r.materialGroupId = extra.materialGroupId;
                r.materialGroup = extra.materialGroup;
                r.materialId = extra.materialId;
                r.material = extra.material;
                r.geoName = extra.geoName;
            } else {
                r.geoTypeId = r.geoTypeId || null;
                r.geoType = r.geoType || null;
                r.materialGroupId = r.materialGroupId || null;
                r.materialGroup = r.materialGroup || null;
                r.materialId = r.materialId || null;
                r.material = r.material || null;
                r.geoName = r.geoName || null;
            }
            if (r.location && !r.location.nameCode) {
                r.location.nameCode = r.location.branchName && r.location.branchCode
                    ? `${r.location.branchName} (${r.location.branchCode})`
                    : (r.location.branchName || r.location.branchCode || null);
            }
            delete r.productId;
            delete r.product;
        }

        const allParams = records.flatMap((r) => (Array.isArray(r.parameters) ? r.parameters : []));
        if (allParams.length > 0) {
            await enrichParameterExtendedFields(allParams, db);
        }
    } catch (_) {}

    return records;
};

assessmentRepository.enrichWithGeoType = assessmentRepository.enrichAssessmentRecords;

/**
 * Assigns auditor(s) to assessment header and records remarks
 */
assessmentRepository.assignAuditor = async (tx, id, { auditorIds = [], remarks, auditors = [] }, status = 'Assigned', auditInfo = {}) => {
    const headerModel = getHeaderModel(tx);
    const auditorModel = getAuditorModel(tx);

    if (auditorModel && auditorIds.length > 0) {
        await auditorModel.deleteMany({
            where: { assessmentId: id },
        });
        await auditorModel.createMany({
            data: auditorIds.map((auditorId) => ({
                assessmentId: id,
                auditorId,
                remarks: remarks || null,
                clientId: auditInfo.clientId || 1000,
                companyId: auditInfo.companyId || null,
                createdBy: auditInfo.updateBy || 'System',
                createdByRole: auditInfo.role || null,
                createdById: auditInfo.userId || null,
            })),
        });
    }

    const updated = await headerModel.update({
        where: { id },
        data: {
            auditorId: auditorIds[0] || null,
            ...(remarks !== undefined ? { remarks } : {}),
            status,
            updateBy: auditInfo.updateBy,
            updateAt: new Date(),
        },
        include: {
            auditor: { select: { id: true, name: true, email: true, role: true } },
            parameters: { where: { deleted: false } },
        },
    });

    return {
        ...updated,
        auditorIds,
        remarks: updated.remarks,
        auditors: auditors.length > 0 ? auditors : (updated.auditor ? [updated.auditor] : []),
    };
};

/**
 * Updates individual parameter audit ratings & remarks & documents & answer
 */
assessmentRepository.updateParameterAudit = async (tx, parameterId, updateData) => {
    const parameterModel = getParameterModel(tx);
    const { answer, selfRating, selfRemarks, actionPlan, ...prismaData } = updateData;

    const updated = await parameterModel.update({
        where: { id: parameterId },
        data: {
            ...prismaData,
            ...(answer !== undefined && prismaData.remarks === undefined ? { remarks: answer } : {}),
            updateAt: new Date(),
        },
    });

    const rawSetClauses = [];
    const rawParams = [];
    let paramIdx = 1;

    if (answer !== undefined) {
        rawSetClauses.push(`"answer" = $${paramIdx++}`);
        rawParams.push(answer);
        updated.answer = answer;
    } else {
        updated.answer = updated.answer !== undefined ? updated.answer : (updated.remarks || null);
    }

    if (selfRating !== undefined) {
        rawSetClauses.push(`"selfRating" = $${paramIdx++}`);
        rawParams.push(selfRating);
        updated.selfRating = selfRating;
    }

    if (selfRemarks !== undefined) {
        rawSetClauses.push(`"selfRemarks" = $${paramIdx++}`);
        rawParams.push(selfRemarks);
        updated.selfRemarks = selfRemarks;
    }

    if (actionPlan !== undefined) {
        rawSetClauses.push(`"actionPlan" = $${paramIdx++}`);
        rawParams.push(actionPlan);
        updated.actionPlan = actionPlan;
    }

    if (rawSetClauses.length > 0) {
        rawSetClauses.push(`"updateAt" = NOW()`);
        rawParams.push(parameterId);
        await tx.$executeRawUnsafe(
            `UPDATE "ASM_Assessment_Parameter" SET ${rawSetClauses.join(', ')} WHERE "id" = $${paramIdx}`,
            ...rawParams
        );
    }

    return updated;
};

/**
 * Updates only the actionPlan field of a single assessment parameter row
 */
assessmentRepository.updateParameterActionPlan = async (tx, parameterId, actionPlan, updateBy = 'System') => {
    await tx.$executeRawUnsafe(
        `UPDATE "ASM_Assessment_Parameter" SET "actionPlan" = $1, "updateBy" = $2, "updateAt" = NOW() WHERE "id" = $3`,
        actionPlan,
        updateBy,
        parameterId
    );

    return { id: parameterId, actionPlan };
};

/**
 * Finds unique clients (MST_GBL_Client) for assessments assigned to a specific auditor
 */
assessmentRepository.findAssignedClientsByAuditor = async (db, auditorId) => {
    const headerModel = getHeaderModel(db);
    const clientModel = (db || prisma).MST_GBL_Client || (db || prisma).mST_GBL_Client;
    if (!clientModel) {
        throw AppError.internal('MST_GBL_Client model delegate not found in Prisma Client. Please run prisma generate.');
    }

    const assignedHeaders = await headerModel.findMany({
        where: {
            deleted: false,
            OR: [
                { auditorId },
                { auditors: { some: { auditorId, deleted: false } } },
            ],
        },
        distinct: ['clientId'],
        select: { clientId: true },
    });

    const clientIds = [
        ...new Set(
            assignedHeaders
                .map((h) => h.clientId)
                .filter((id) => id !== null && id !== undefined)
        ),
    ];

    if (clientIds.length === 0) {
        return [];
    }

    return await clientModel.findMany({
        where: { clientId: { in: clientIds } },
        orderBy: { name: 'asc' },
        include: {
            shipper: {
                select: { id: true, companyName: true, cin: true, isActive: true },
            },
            shipperType: {
                select: { id: true, codeValue: true, description: true },
            },
        },
    });
};

/**
 * Finds parameters by assessmentId
 */
assessmentRepository.findParametersByAssessmentId = async (db, assessmentId) => {
    const parameterModel = getParameterModel(db);
    return await parameterModel.findMany({
        where: { assessmentId, deleted: false },
    });
};

/**
 * Updates header status and metadata
 */
assessmentRepository.updateHeader = async (tx, id, data) => {
    const headerModel = getHeaderModel(tx);
    const { geoTypeId, materialGroupId, materialId, geoName, productId, ...prismaData } = data;

    const result = await headerModel.update({
        where: { id },
        data: {
            ...prismaData,
            updateAt: new Date(),
        },
        include: {
            parameters: { where: { deleted: false } },
        },
    });

    const updateFields = [];
    const params = [];
    let idx = 1;

    if (geoTypeId !== undefined) {
        updateFields.push(`"geoTypeId" = $${idx++}`);
        params.push(geoTypeId);
        result.geoTypeId = geoTypeId;
    }
    if (materialGroupId !== undefined) {
        updateFields.push(`"materialGroupId" = $${idx++}`);
        params.push(materialGroupId);
        result.materialGroupId = materialGroupId;
    }
    if (materialId !== undefined) {
        updateFields.push(`"materialId" = $${idx++}`);
        params.push(materialId);
        result.materialId = materialId;
    }
    if (geoName !== undefined) {
        updateFields.push(`"geoName" = $${idx++}`);
        params.push(geoName);
        result.geoName = geoName;
    }

    if (updateFields.length > 0) {
        params.push(id);
        await (tx.$executeRawUnsafe ? tx : prisma).$executeRawUnsafe(
            `UPDATE "ASM_Assessment_Header" SET ${updateFields.join(', ')} WHERE "id" = $${idx}`,
            ...params
        );
    }

    delete result.productId;
    delete result.product;

    return result;
};

/**
 * Soft delete assessment(s) and their parameters
 */
assessmentRepository.softDeleteAssessment = async (tx, idOrIds, auditInfo = {}) => {
    const ids = (Array.isArray(idOrIds) ? idOrIds : [idOrIds]).filter(Boolean);
    const headerModel = getHeaderModel(tx);
    const parameterModel = getParameterModel(tx);
    const auditorModel = getAuditorModel(tx);
    const now = new Date();
    const deletedBy = auditInfo.deletedBy || 'System';

    await parameterModel.updateMany({
        where: { assessmentId: { in: ids } },
        data: {
            deleted: true,
            deletedAt: now,
            deletedBy,
        },
    });

    if (auditorModel) {
        await auditorModel.updateMany({
            where: { assessmentId: { in: ids } },
            data: {
                deleted: true,
                deletedAt: now,
                deletedBy,
            },
        });
    }

    return await headerModel.updateMany({
        where: { id: { in: ids } },
        data: {
            deleted: true,
            deletedAt: now,
            deletedBy,
        },
    });
};

const resolveShipperConfigUserKey = (user = {}) => {
    if (user?.id) return String(user.id).trim();
    if (user?.clientId) return `client_${user.clientId}`;
    return 'default';
};

/**
 * Persists the latest Shipper Report search weightageConfiguration and matched assessment IDs per user
 */
assessmentRepository.saveShipperWeightageConfig = async (db, user, weightageConfiguration = [], assessmentIds = []) => {
    const client = db || prisma;
    const userKey = resolveShipperConfigUserKey(user);
    const clientId = user?.clientId ? Number(user.clientId) : null;
    const configJson = JSON.stringify(Array.isArray(weightageConfiguration) ? weightageConfiguration : []);
    const cleanIds = Array.isArray(assessmentIds) ? assessmentIds.map(String).filter(Boolean) : [];

    await client.$executeRawUnsafe(
        `INSERT INTO "ASM_Shipper_Report_Config" ("userId", "clientId", "weightageConfiguration", "assessmentIds", "updatedAt")
         VALUES ($1, $2, $3::jsonb, $4::text[], NOW())
         ON CONFLICT ("userId") DO UPDATE SET
           "clientId" = EXCLUDED."clientId",
           "weightageConfiguration" = EXCLUDED."weightageConfiguration",
           "assessmentIds" = EXCLUDED."assessmentIds",
           "updatedAt" = NOW()`,
        userKey,
        clientId,
        configJson,
        cleanIds
    );
};

/**
 * Retrieves the saved Shipper Report weightageConfiguration for a user
 */
assessmentRepository.getSavedShipperWeightageConfig = async (db, user, assessmentId = null, requireMatchingAssessment = false) => {
    const client = db || prisma;
    const userKey = resolveShipperConfigUserKey(user);

    const rows = await client.$queryRawUnsafe(
        `SELECT "weightageConfiguration", "assessmentIds" FROM "ASM_Shipper_Report_Config" WHERE "userId" = $1 LIMIT 1`,
        userKey
    );

    if (!rows || rows.length === 0) return null;
    const row = rows[0];
    if (requireMatchingAssessment && assessmentId) {
        const ids = Array.isArray(row.assessmentIds) ? row.assessmentIds : [];
        if (!ids.includes(String(assessmentId))) {
            return null;
        }
    }

    return Array.isArray(row.weightageConfiguration) && row.weightageConfiguration.length > 0
        ? row.weightageConfiguration
        : null;
};

/**
 * Fetches role name by role UUID for header-based role scoping checks
 */
assessmentRepository.findRoleById = async (db, roleId) => {
    const client = db || prisma;
    return await client.MST_GBL_Role.findUnique({
        where: { id: roleId },
        select: { roleName: true },
    });
};

/**
 * Fetches assessments with header relations, auditors, and active parameters for dashboard aggregation
 */
assessmentRepository.findDashboardAssessments = async (db, where = {}) => {
    const headerModel = assessmentRepository.getHeaderModel(db);
    return await headerModel.findMany({
        where: {
            ...where,
            deleted: false,
        },
        orderBy: { createdAt: 'desc' },
        select: {
            id: true,
            assessmentNo: true,
            status: true,
            createdAt: true,
            updateAt: true,
            toBeCompletedBy: true,
            clientId: true,
            serviceId: true,
            subServiceId: true,
            demandedById: true,
            assesmentOfId: true,
            auditorId: true,
            demandedBy: {
                select: {
                    id: true,
                    companyName: true,
                },
            },
            assesmentOf: {
                select: {
                    id: true,
                    companyName: true,
                },
            },
            service: {
                select: {
                    id: true,
                    serviceCode: true,
                    nameCode: true,
                },
            },
            subService: {
                select: {
                    id: true,
                    name: true,
                },
            },
            auditors: {
                where: { deleted: false },
                select: {
                    auditorId: true,
                },
            },
            parameters: {
                where: { deleted: false },
                select: {
                    id: true,
                    rating: true,
                    status: true,
                },
            },
        },
    });
};

module.exports = assessmentRepository;
