const prisma = require('../prisma/prisma');
const { getModelFieldsWithTypes , getModelFieldNames, getRelationType  , getRelatedModelName } = require('./dmmfHelper');
const { getLabel, resolveLang, Label } = require('../../../labels/label');
const commonUtil = require("./commonUtil");
const commonErrorHandler = require('../errors/commonErrorHandler');
const AppError = require('../errors/AppError');
const tableSettingMap = require("../reporting/tableSettingMap");
const { exportTableReport } = require('../reporting/reportDownloadService');

const DEFAULT_EXPORT_LIMIT = 10000;

const GEO_CLIENT_WISE_CONFIG = {
    MST_ADM_GEO_City: {
        relationKey: 'clientWiseCity',
    },
    MST_OPS_GEO_PostalCode: {
        relationKey: 'area',
        nestedRelationKey: 'MST_ADM_GEO_City_ClientWise',
    },
    MST_OPS_GEO_PostalCode_Area: {
        relationKey: 'MST_ADM_GEO_City_ClientWise',
    },
    MST_OPS_GEO_Suburb: {
        relationKey: 'MST_ADM_GEO_City_ClientWise',
    },
};

const getScopedCompanyAndClient = ({ companyId, clientId }) => {
    let targetCompanyId = companyId;
    if (Array.isArray(companyId)) {
        targetCompanyId = companyId.map(id => (id ? String(id).trim().toLowerCase() : "")).filter(Boolean);
        if (targetCompanyId.length === 0) targetCompanyId = undefined;
    } else if (typeof companyId === 'string' && companyId.trim()) {
        targetCompanyId = companyId.trim().toLowerCase();
    }

    const targetClientId = Array.isArray(clientId)
        ? clientId.find(id => id && Number(id) !== 1000)
        : (clientId && Number(clientId) !== 1000 ? clientId : undefined);

    return { targetCompanyId, targetClientId };
};

const buildGeoClientWiseIncludeConfig = ({ companyId, clientId, select, include, relationKey, nestedRelationKey }) => {
    const { targetCompanyId, targetClientId } = getScopedCompanyAndClient({ companyId, clientId });

    const scopedWhere = {
        ...(targetCompanyId && { companyId: Array.isArray(targetCompanyId) ? { in: targetCompanyId } : targetCompanyId }),
        ...(targetClientId && { clientId: { in: Array.from(new Set([Number(targetClientId), 1000])) } })
    };

    const branchInclude = {
        deliveryBranch: true,
        pickupBranch: true,
        hub: true,
        salesOffice: true
    };

    const branchSelect = {
        id: true,
        companyId: true,
        clientId: true,
        deliveryBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
        pickupBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
        hub: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
        salesOffice: { select: { id: true, branchName: true, branchCode: true, nameCode: true } }
    };

    const nestedIncludeConfig = nestedRelationKey
        ? {
            [relationKey]: {
                include: {
                    [nestedRelationKey]: {
                        where: scopedWhere,
                        include: branchInclude
                    }
                }
            }
        }
        : {
            [relationKey]: {
                where: scopedWhere,
                include: branchInclude
            }
        };

    const nestedSelectConfig = nestedRelationKey
        ? {
            [relationKey]: {
                select: {
                    id: true,
                    name: true,
                    code: true,
                    [nestedRelationKey]: {
                        where: scopedWhere,
                        select: branchSelect
                    }
                }
            }
        }
        : {
            [relationKey]: {
                where: scopedWhere,
                select: branchSelect
            }
        };

    if (!select) {
        if (!include) include = {};
        Object.assign(include, nestedIncludeConfig);
        return { select, include };
    }

    if (typeof select === 'object' && !Array.isArray(select)) {
        Object.assign(select, nestedSelectConfig);
    }

    return { select, include };
};

const applyGeoClientWiseInclude = ({ table, companyId, clientId, select, include }) => {
    const config = GEO_CLIENT_WISE_CONFIG[table];
    if (!config) {
        return { select, include };
    }

    return buildGeoClientWiseIncludeConfig({
        companyId,
        clientId,
        select,
        include,
        relationKey: config.relationKey,
        nestedRelationKey: config.nestedRelationKey
    });
};

const getSoftDeleteFieldMeta = async (table) => {
    const fieldNames = await getModelFieldNames(table);

    return {
        hasDeleted: fieldNames.includes('deleted'),
        hasDeletedAt: fieldNames.includes('deletedAt'),
        hasDeletedBy: fieldNames.includes('deletedBy'),
        hasIsActive: fieldNames.includes('isActive'),
        hasActive: fieldNames.includes('active')
    };
};

const applyDefaultNotDeletedFilter = async ({ table, where = {}, includeDeleted = false }) => {
    const shouldIncludeDeleted = includeDeleted === true || includeDeleted === 'true';

    if (shouldIncludeDeleted) {
        return where;
    }

    const softDeleteMeta = await getSoftDeleteFieldMeta(table);
    if (!softDeleteMeta.hasDeleted) {
        return where;
    }

    if (where.deleted === undefined) {
        where.deleted = false;
    }

    return where;
};

const applyScopedFieldFilter = async ({ table, where, field, value }) => {
    if (value === undefined || value === null || String(value).trim() === '') {
        return;
    }

    const fieldNames = await getModelFieldNames(table);
    if (fieldNames.includes(field)) {
        where[field] = value;
    }
};

const filterClientWiseCityInResult = (obj, companyId, clientId) => {
    if (!obj || typeof obj !== 'object') return obj;

    const { targetCompanyId, targetClientId } = getScopedCompanyAndClient({ companyId, clientId });

    // Fallback to obj.companyId if parent/header object has companyId
    const effectiveCompanyId = targetCompanyId || (obj.companyId ? String(obj.companyId).trim().toLowerCase() : null);
    const effectiveClientId = targetClientId || (obj.clientId && Number(obj.clientId) !== 1000 ? obj.clientId : null);

    if (Array.isArray(obj)) {
        return obj.map(item => filterClientWiseCityInResult(item, companyId, clientId));
    }

    for (const key of Object.keys(obj)) {
        if ((key === 'clientWiseCity' || key === 'MST_ADM_GEO_City_ClientWise') && Array.isArray(obj[key])) {
            const compId = effectiveCompanyId;
            const clId = effectiveClientId;

            obj[key] = obj[key].filter(item => {
                const matchCompany = !compId || (item.companyId && String(item.companyId).trim().toLowerCase() === String(compId).trim().toLowerCase());
                const matchClient = !clId || Number(item.clientId) === Number(clId) || Number(item.clientId) === 1000;
                return matchCompany && matchClient;
            });
        }
        if (obj[key] && typeof obj[key] === 'object') {
            const childCompId = effectiveCompanyId || obj.companyId;
            const childClientId = effectiveClientId || obj.clientId;
            filterClientWiseCityInResult(obj[key], childCompId, childClientId);
        }
    }

    return obj;
};

const sanitizeNestedRelationArgs = async (relatedModelName, relationArgs, scopedScope = {}) => {
    if (!relationArgs || typeof relationArgs !== 'object' || Array.isArray(relationArgs)) {
        return relationArgs;
    }

    const sanitized = { ...relationArgs };

    if (relationArgs.select && typeof relationArgs.select === 'object' && !Array.isArray(relationArgs.select)) {
        sanitized.select = await sanitizeSelectForModel(relatedModelName, relationArgs.select, scopedScope);
    }

    if (relationArgs.include && typeof relationArgs.include === 'object' && !Array.isArray(relationArgs.include)) {
        sanitized.include = await sanitizeIncludeForModel(relatedModelName, relationArgs.include, scopedScope);
    }

    if (sanitized.select && sanitized.include && typeof sanitized.select === 'object' && typeof sanitized.include === 'object') {
        sanitized.select = {
            ...sanitized.select,
            ...sanitized.include
        };
        delete sanitized.include;
    }

    return sanitized;
};

const sanitizeIncludeForModel = async (modelName, include, scopedScope = {}) => {
    if (!include || typeof include !== 'object' || Array.isArray(include)) {
        return include;
    }

    const validFields = new Set(await getModelFieldNames(modelName));
    const sanitized = {};

    const { targetCompanyId, targetClientId } = scopedScope;
    const scopedWhere = {
        ...(targetCompanyId && { companyId: Array.isArray(targetCompanyId) ? { in: targetCompanyId } : targetCompanyId }),
        ...(targetClientId && { clientId: { in: Array.from(new Set([Number(targetClientId), 1000])) } })
    };
    const hasScopedWhere = Object.keys(scopedWhere).length > 0;

    for (const [fieldName, fieldValue] of Object.entries(include)) {
        if (!validFields.has(fieldName)) continue;

        const relatedModelName = await getRelatedModelName(modelName, fieldName);
        if (!relatedModelName) continue;

        if (fieldName === 'clientWiseCity' || relatedModelName === 'MST_ADM_GEO_City_ClientWise') {
            const branchInclude = {
                deliveryBranch: true,
                pickupBranch: true,
                hub: true,
                salesOffice: true
            };

            if (fieldValue === true) {
                sanitized[fieldName] = {
                    ...(hasScopedWhere && { where: scopedWhere }),
                    include: branchInclude
                };
            } else if (fieldValue && typeof fieldValue === 'object' && !Array.isArray(fieldValue)) {
                sanitized[fieldName] = {
                    ...fieldValue,
                    ...(hasScopedWhere && {
                        where: {
                            ...(fieldValue.where || {}),
                            ...scopedWhere
                        }
                    }),
                    include: {
                        ...branchInclude,
                        ...(fieldValue.include || {})
                    }
                };
            } else {
                sanitized[fieldName] = fieldValue;
            }
            continue;
        }

        if (relatedModelName === 'MST_ADM_GEO_City') {
            const branchInclude = {
                deliveryBranch: true,
                pickupBranch: true,
                hub: true,
                salesOffice: true
            };
            const cityClientWiseInclude = {
                clientWiseCity: {
                    ...(hasScopedWhere && { where: scopedWhere }),
                    include: branchInclude
                }
            };

            if (fieldValue === true) {
                sanitized[fieldName] = {
                    include: cityClientWiseInclude
                };
            } else if (fieldValue && typeof fieldValue === 'object' && !Array.isArray(fieldValue)) {
                const nested = await sanitizeNestedRelationArgs(relatedModelName, fieldValue, scopedScope);
                if (typeof nested === 'object' && nested !== null) {
                    if (nested.select) {
                        sanitized[fieldName] = {
                            ...nested,
                            select: {
                                ...nested.select,
                                ...cityClientWiseInclude
                            }
                        };
                    } else {
                        sanitized[fieldName] = {
                            ...nested,
                            include: {
                                ...cityClientWiseInclude,
                                ...(nested.include || {})
                            }
                        };
                    }
                } else {
                    sanitized[fieldName] = nested;
                }
            } else {
                sanitized[fieldName] = fieldValue;
            }
            continue;
        }

        if (fieldValue === true) {
            sanitized[fieldName] = true;
            continue;
        }

        if (fieldValue && typeof fieldValue === 'object' && !Array.isArray(fieldValue)) {
            sanitized[fieldName] = await sanitizeNestedRelationArgs(relatedModelName, fieldValue, scopedScope);
            continue;
        }

        sanitized[fieldName] = fieldValue;
    }

    return sanitized;
};

const sanitizeSelectForModel = async (modelName, select, scopedScope = {}) => {
    if (!select || typeof select !== 'object' || Array.isArray(select)) {
        return select;
    }

    const validFields = new Set(await getModelFieldNames(modelName));
    const sanitized = {};

    const { targetCompanyId, targetClientId } = scopedScope;
    const scopedWhere = {
        ...(targetCompanyId && { companyId: Array.isArray(targetCompanyId) ? { in: targetCompanyId } : targetCompanyId }),
        ...(targetClientId && { clientId: { in: Array.from(new Set([Number(targetClientId), 1000])) } })
    };
    const hasScopedWhere = Object.keys(scopedWhere).length > 0;

    for (const [fieldName, fieldValue] of Object.entries(select)) {
        if (!validFields.has(fieldName)) continue;

        const relatedModelName = await getRelatedModelName(modelName, fieldName);
        if (!relatedModelName) {
            sanitized[fieldName] = fieldValue;
            continue;
        }

        if (fieldName === 'clientWiseCity' || relatedModelName === 'MST_ADM_GEO_City_ClientWise') {
            const branchSelect = {
                id: true,
                companyId: true,
                clientId: true,
                deliveryBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                pickupBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                hub: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                salesOffice: { select: { id: true, branchName: true, branchCode: true, nameCode: true } }
            };

            if (fieldValue === true) {
                sanitized[fieldName] = {
                    ...(hasScopedWhere && { where: scopedWhere }),
                    select: branchSelect
                };
            } else if (fieldValue && typeof fieldValue === 'object' && !Array.isArray(fieldValue)) {
                sanitized[fieldName] = {
                    ...fieldValue,
                    ...(hasScopedWhere && {
                        where: {
                            ...(fieldValue.where || {}),
                            ...scopedWhere
                        }
                    })
                };
            } else {
                sanitized[fieldName] = fieldValue;
            }
            continue;
        }

        if (relatedModelName === 'MST_ADM_GEO_City') {
            const branchSelect = {
                id: true,
                companyId: true,
                clientId: true,
                deliveryBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                pickupBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                hub: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                salesOffice: { select: { id: true, branchName: true, branchCode: true, nameCode: true } }
            };
            const cityClientWiseSelect = {
                clientWiseCity: {
                    ...(hasScopedWhere && { where: scopedWhere }),
                    select: branchSelect
                }
            };

            if (fieldValue === true) {
                sanitized[fieldName] = {
                    select: {
                        id: true,
                        name: true,
                        cityCode: true,
                        stateId: true,
                        countryId: true,
                        ...cityClientWiseSelect
                    }
                };
            } else if (fieldValue && typeof fieldValue === 'object' && !Array.isArray(fieldValue)) {
                const nested = await sanitizeNestedRelationArgs(relatedModelName, fieldValue, scopedScope);
                if (typeof nested === 'object' && nested !== null) {
                    if (nested.select) {
                        sanitized[fieldName] = {
                            ...nested,
                            select: {
                                ...nested.select,
                                ...cityClientWiseSelect
                            }
                        };
                    } else if (nested.include) {
                        sanitized[fieldName] = {
                            ...nested,
                            include: {
                                clientWiseCity: {
                                    ...(hasScopedWhere && { where: scopedWhere }),
                                    include: {
                                        deliveryBranch: true,
                                        pickupBranch: true,
                                        hub: true,
                                        salesOffice: true
                                    }
                                },
                                ...nested.include
                            }
                        };
                    } else {
                        sanitized[fieldName] = nested;
                    }
                } else {
                    sanitized[fieldName] = nested;
                }
            } else {
                sanitized[fieldName] = fieldValue;
            }
            continue;
        }

        if (fieldValue === true) {
            sanitized[fieldName] = true;
            continue;
        }

        if (fieldValue && typeof fieldValue === 'object' && !Array.isArray(fieldValue)) {
            sanitized[fieldName] = await sanitizeNestedRelationArgs(relatedModelName, fieldValue, scopedScope);
            continue;
        }

        sanitized[fieldName] = fieldValue;
    }

    return sanitized;
};

const getTranslatedFields = async ({ table, entityId, languageCode }) => {
    if (!languageCode || languageCode === 'en') return {};

    const translations = await prisma.MST_GBL_Translation.findMany({
        where: { entityType: table, entityId, languageCode },
    });

    return translations.reduce((acc, tr) => {
        const key = tr.key?.split('.').pop();
        if (key) acc[key] = tr.value;
        return acc;
    }, {});
};

const extractDeleteIds = (req) => {
    const body = req.body || {};
    const paramId = req.params?.id;

    if (Array.isArray(body.ids)) {
        return body.ids
            .map(id => typeof id === 'string' ? id.trim() : id)
            .filter(id => id !== undefined && id !== null && String(id).trim() !== '');
    }

    if (body.id !== undefined && body.id !== null && String(body.id).trim() !== '') {
        return [body.id];
    }

    if (paramId !== undefined && paramId !== null && String(paramId).trim() !== '') {
        return [paramId];
    }

    return [];
};

const sanitizeOrderByForModel = async (modelName, sortBy, sortOrder) => {
    try {
        const isFieldValid = async (targetModel, fieldPath) => {
            if (!targetModel || typeof targetModel !== 'string' || !fieldPath) return false;
            if (!fieldPath.includes('.')) {
                const fields = new Set(await getModelFieldNames(targetModel).catch(() => []));
                return fields.has(fieldPath);
            }
            const parts = fieldPath.split('.');
            let currentModel = targetModel;
            for (let i = 0; i < parts.length - 1; i++) {
                const relName = parts[i];
                const fields = new Set(await getModelFieldNames(currentModel).catch(() => []));
                if (!fields.has(relName)) return false;
                currentModel = await getRelatedModelName(currentModel, relName).catch(() => null);
                if (!currentModel) return false;
            }
            const lastField = parts[parts.length - 1];
            const finalFields = new Set(await getModelFieldNames(currentModel).catch(() => []));
            return finalFields.has(lastField);
        };

        if (Array.isArray(sortBy)) {
            const validOrders = [];
            for (let i = 0; i < sortBy.length; i++) {
                const field = sortBy[i];
                if (typeof field === 'string' && (await isFieldValid(modelName, field))) {
                    const order = Array.isArray(sortOrder)
                        ? (sortOrder[i]?.toString().toLowerCase() === 'desc' ? 'desc' : 'asc')
                        : (typeof sortOrder === 'string' && sortOrder.toLowerCase() === 'desc' ? 'desc' : 'asc');
                    if (field.includes('.')) {
                        const parts = field.split('.');
                        let nestedOrder = { [parts[parts.length - 1]]: order };
                        for (let j = parts.length - 2; j >= 0; j--) {
                            nestedOrder = { [parts[j]]: nestedOrder };
                        }
                        validOrders.push(nestedOrder);
                    } else {
                        validOrders.push({ [field]: order });
                    }
                }
            }
            if (validOrders.length > 0) return validOrders;
        } else if (sortBy && typeof sortBy === 'string') {
            const isValid = await isFieldValid(modelName, sortBy);
            if (isValid) {
                const order = (sortOrder?.toString().toLowerCase() === 'desc') ? 'desc' : 'asc';
                if (sortBy.includes('.')) {
                    const parts = sortBy.split('.');
                    let nestedOrder = { [parts[parts.length - 1]]: order };
                    for (let j = parts.length - 2; j >= 0; j--) {
                        nestedOrder = { [parts[j]]: nestedOrder };
                    }
                    return nestedOrder;
                }
                return { [sortBy]: order };
            }
        }

        const validFields = new Set(await getModelFieldNames(modelName).catch(() => []));
        if (validFields.has('createdAt')) return { createdAt: 'desc' };
        if (validFields.has('id')) return { id: 'desc' };
        return undefined;
    } catch {
        return { createdAt: 'desc' };
    }
};

const resolveFieldRef = (targetModelName, val) => {
    if (typeof val === 'string' && val.trim() !== '') {
        const trimmed = val.trim();
        if (prisma[targetModelName]?.fields?.[trimmed]) {
            return prisma[targetModelName].fields[trimmed];
        }
    }
    return val;
};

const constructFilter = async (body, modelName) => {
    const {
        page = 1,
        limit = 150,
        sortBy = 'createdAt',
        sortOrder = 'desc',
        search = {},
        filters = {},
        select,
        include,
        distinctField,
        isActive,
    } = body;

    const globalSearchFields = await getModelFieldsWithTypes(modelName);
    const where = {};

    if (filters.isActive === undefined && isActive !== undefined && globalSearchFields['isActive']) {
        filters.isActive = isActive;
    }

    // 🔹 GLOBAL SEARCH
    if (search.name) {
        const keyword = search.name.toString().trim();
        const orConditions = Object.entries(globalSearchFields).flatMap(([field, type]) => {
            if (type.isList) return [];

            switch (type.type) {
                case 'String':
                    return [{ [field]: { contains: keyword, mode: 'insensitive' } }];
                case 'Int': {
                    const num = Number(keyword);
                    if (!isNaN(num) && Number.isInteger(num) && num >= -2147483648 && num <= 2147483647) {
                        return [{ [field]: num }];
                    }
                    return [];
                }
                case 'Float': {
                    const num = Number(keyword);
                    return !isNaN(num) ? [{ [field]: num }] : [];
                }
                case 'BigInt':
                    try {
                        return !isNaN(keyword) ? [{ [field]: BigInt(keyword) }] : [];
                    } catch {
                        return [];
                    }
                case 'Boolean':
                    return ['true', 'false'].includes(keyword.toLowerCase())
                        ? [{ [field]: keyword.toLowerCase() === 'true' }]
                        : [];
                case 'DateTime':
                    if (/^\d{4}-\d{2}-\d{2}/.test(keyword)) {
                        const date = new Date(keyword);
                        if (!isNaN(date.getTime())) return [{ [field]: date }];
                    }
                    return [];
                default:
                    return [];
            }
        });

        if (orConditions.length) {
            where.OR = orConditions;
        }
    }

    // 🔹 CONDITION BUILDER (supports nested fields)
    // constructFilter.js — buildCondition function replace karo

    const buildCondition = async (key, cond, currentModelName = modelName) => {
        if (cond === null || cond === undefined) return { [key]: cond };

        const parts = key.split(".");

        if (parts.length > 1) {
            const [relation, ...rest] = parts;
            const nestedKey = rest.join(".");

            const isManyRelation = await getRelationType(currentModelName, relation);
            const wrapper = isManyRelation ? 'some' : 'is';

            // ✅ Related model ka naam lo
            const relatedModelName = await getRelatedModelName(currentModelName, relation);

            return {
                [relation]: {
                    [wrapper]: await buildCondition(nestedKey, cond, relatedModelName) // ✅ related model pass karo
                }
            };
        }

        // ✅ Current model ke fields fetch karo (nested model support)
        const currentModelFields = await getModelFieldsWithTypes(currentModelName);
        const fieldMeta = currentModelFields[key];

        const buildBlankCondition = (blank) => {
            const wantsBlank = blank === true || blank === 'true';
            const isString = fieldMeta?.type === 'String';
            const isOptional = fieldMeta?.isRequired === false;

            if (wantsBlank) {
                if (isString && isOptional) return { OR: [{ [key]: null }, { [key]: '' }] };
                if (isString) return { [key]: '' };
                if (isOptional) return { [key]: null };
                return {};
            }

            if (isString && isOptional) {
                return { AND: [{ [key]: { not: null } }, { [key]: { not: '' } }] };
            }

            if (isString) return { [key]: { not: '' } };
            if (isOptional) return { [key]: { not: null } };
            return {};
        };

        if (fieldMeta?.isList) {
            if (Array.isArray(cond)) return { [key]: { hasSome: cond } };
            if (typeof cond !== "object") return { [key]: { has: cond } };
            if (cond.has !== undefined) return { [key]: { has: cond.has } };
            if (cond.contains !== undefined) return { [key]: { has: cond.contains } };
            if (Array.isArray(cond.hasSome)) return { [key]: { hasSome: cond.hasSome } };
            if (Array.isArray(cond.hasEvery)) return { [key]: { hasEvery: cond.hasEvery } };
            if (cond.isEmpty !== undefined) return { [key]: { isEmpty: cond.isEmpty } };

            return { [key]: cond };
        }

        // Primitive value or logical array (OR / AND)
        if (typeof cond !== "object" || Array.isArray(cond)) {
            if ((key === 'OR' || key === 'AND') && Array.isArray(cond)) {
                const transformedArray = await Promise.all(cond.map(async (item) => {
                    if (item && typeof item === 'object' && !Array.isArray(item)) {
                        const obj = {};
                        for (const [subKey, subVal] of Object.entries(item)) {
                            const builtSub = await buildCondition(subKey, subVal, currentModelName);
                            Object.assign(obj, builtSub);
                        }
                        return obj;
                    }
                    return item;
                }));
                return { [key]: transformedArray };
            }
            if (fieldMeta?.type === "String" && typeof cond === "string") {
                return { [key]: { equals: cond, mode: "insensitive" } };
            }
            if (['Int', 'Float', 'BigInt', 'Decimal', 'DateTime'].includes(fieldMeta?.type) && typeof cond === "string") {
                const ref = resolveFieldRef(currentModelName, cond);
                if (ref !== cond) return { [key]: ref };
            }
            return { [key]: cond };
        }

        if (cond.blank !== undefined) {
            return buildBlankCondition(cond.blank);
        }

        // ENUM
        if (fieldMeta?.kind === "enum") {
            if (cond.not !== undefined) return { [key]: { not: cond.not } };
            if (cond.notIn !== undefined || Array.isArray(cond.notIn)) return { [key]: { notIn: cond.notIn } };
            if (cond.equals) return { [key]: { equals: cond.equals } };
            if (Array.isArray(cond.in)) return { [key]: { in: cond.in } };
            return { [key]: { equals: cond } };
        }

        // STRING ✅ mode correctly lagega ab
        if (fieldMeta?.type === "String") {
            const isCaseSensitive = cond.caseSensitive === true;
            const mode = isCaseSensitive ? undefined : "insensitive";
            const notContains = cond.notContains ?? cond.doesNotContain ?? cond.not_contains;

            if (notContains !== undefined)
                return { [key]: { not: { contains: notContains }, ...(mode && { mode }) } };
            if (cond.not !== undefined)
                return { [key]: { not: cond.not } };
            if (cond.contains !== undefined)
                return { [key]: { contains: cond.contains, ...(mode && { mode }) } };
            if (cond.startsWith !== undefined)
                return { [key]: { startsWith: cond.startsWith, ...(mode && { mode }) } };
            if (cond.endsWith !== undefined)
                return { [key]: { endsWith: cond.endsWith, ...(mode && { mode }) } };
            if (cond.equals !== undefined)
                return { [key]: { equals: cond.equals, ...(mode && { mode }) } };
            if (Array.isArray(cond.in))
                return { [key]: { in: cond.in } };

            return { [key]: cond };
        }

        // JSON
        if (fieldMeta?.type === "Json") {
            const jsonCondition = {};

            if (Array.isArray(cond.path)) {
                jsonCondition.path = cond.path;
            }

            if (cond.contains !== undefined) {
                jsonCondition.string_contains = cond.contains;
            }

            if (cond.startsWith !== undefined) {
                jsonCondition.string_starts_with = cond.startsWith;
            }

            if (cond.endsWith !== undefined) {
                jsonCondition.string_ends_with = cond.endsWith;
            }

            if (cond.array_contains !== undefined) {
                jsonCondition.array_contains = cond.array_contains;
            }

            if (cond.equals !== undefined) {
                jsonCondition.equals = cond.equals;
            }

            if (cond.not !== undefined) {
                jsonCondition.not = cond.not;
            }

            return { [key]: Object.keys(jsonCondition).length ? jsonCondition : cond };
        }

        // DateTime — convert string values to Date objects or FieldRef
        if (fieldMeta?.type === 'DateTime') {
            const toDateOrRef = (v) => {
                if (typeof v === 'string') {
                    const ref = resolveFieldRef(currentModelName, v);
                    if (ref !== v) return ref;
                    const date = new Date(v);
                    return !isNaN(date.getTime()) ? date : v;
                }
                return v;
            };
            const dtCond = {};
            const dtAliases = {
                greaterThan: 'gt', gt: 'gt',
                greaterThanOrEqual: 'gte', gte: 'gte',
                lessThan: 'lt', lt: 'lt',
                lessThanOrEqual: 'lte', lte: 'lte',
                equals: 'equals', not: 'not',
            };
            let hasDt = false;
            for (const [alias, prismaOp] of Object.entries(dtAliases)) {
                if (cond[alias] !== undefined) {
                    dtCond[prismaOp] = toDateOrRef(cond[alias]);
                    hasDt = true;
                }
            }
            if (hasDt) return { [key]: dtCond };
        }

        // NUMERIC (Int, Float, BigInt, Decimal)
        if (['Int', 'Float', 'BigInt', 'Decimal'].includes(fieldMeta?.type) || !fieldMeta) {
            const numericCond = {};
            const aliases = {
                greaterThan: 'gt', gt: 'gt',
                greaterThanOrEqual: 'gte', gte: 'gte',
                lessThan: 'lt', lt: 'lt',
                lessThanOrEqual: 'lte', lte: 'lte',
                equals: 'equals', not: 'not',
                in: 'in', notIn: 'notIn',
            };
            let hasAlias = false;
            for (const [alias, prismaOp] of Object.entries(aliases)) {
                if (cond[alias] !== undefined) {
                    let val = cond[alias];
                    if (typeof val === 'string') {
                        const ref = resolveFieldRef(currentModelName, val);
                        if (ref !== val) {
                            val = ref;
                        } else if (!isNaN(Number(val))) {
                            val = Number(val);
                        }
                    }
                    numericCond[prismaOp] = val;
                    hasAlias = true;
                }
            }
            if (hasAlias) return { [key]: numericCond };
        }

        return { [key]: cond };
    };

    const mergeBuiltCondition = (target, built) => {
        if (!built || Object.keys(built).length === 0) return;

        const { AND, OR, ...rest } = built;

        if (Array.isArray(AND) && AND.length) {
            target.AND = [...(target.AND || []), ...AND];
        }

        if (Array.isArray(OR) && OR.length) {
            target.AND = [...(target.AND || []), { OR }];
        }

        Object.assign(target, rest);
    };

    // 🔹 APPLY FILTERS
    // 🔹 APPLY FILTERS
    for (const [key, value] of Object.entries(filters)) {

        if (['createdAt', 'updatedAt'].includes(key) && Array.isArray(value) && value.length === 2) {
            where[key] = { gte: new Date(value[0]), lte: new Date(value[1]) };
            continue;
        }

        // Any DateTime field sent as [start, end] array → range filter
        if (Array.isArray(value) && value.length === 2 && !value.some(v => typeof v === 'object')) {
            const d0 = new Date(value[0]);
            const d1 = new Date(value[1]);
            if (!isNaN(d0) && !isNaN(d1)) {
                where[key] = { gte: d0, lte: d1 };
                continue;
            }
        }

        if (key === 'isActive') {
            if (globalSearchFields['isActive']) {
                if (value === 'all' || value === null || value === undefined) {
                    delete where[key];
                } else if (value === 'false' || value === false) {
                    where[key] = false;
                } else if (value === 'true' || value === true) {
                    where[key] = true;
                } else {
                    where[key] = Boolean(value);
                }
            }
            continue;
        }

        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            if (value.some || value.every || value.none) {
                where[key] = value;
                continue;
            }

            if (Array.isArray(value.conditions)) {
                const subConditions = await Promise.all(
                    value.conditions.map(cond => buildCondition(key, cond))
                );

                if (!subConditions.length) continue;

                const isNegative = (c) => {
                    if (!c || typeof c !== 'object') return false;
                    return Boolean(
                        c.notContains !== undefined ||
                        c.doesNotContain !== undefined ||
                        c.not_contains !== undefined ||
                        c.notIn !== undefined ||
                        c.not_in !== undefined ||
                        c.not !== undefined ||
                        c.notEquals !== undefined ||
                        c.not_equals !== undefined ||
                        c.ne !== undefined ||
                        c.notStartsWith !== undefined ||
                        c.doesNotStartWith !== undefined ||
                        c.notEndsWith !== undefined ||
                        c.doesNotEndWith !== undefined
                    );
                };

                const allNegative = value.conditions.length > 1 && value.conditions.every(isNegative);
                const effectiveMode = (value.mode === 'AND' || allNegative) ? 'AND' : 'OR';

                if (effectiveMode === 'AND') {
                    if (!where.AND) where.AND = [];
                    where.AND.push(...subConditions);
                } else {
                    if (!where.AND) where.AND = [];
                    where.AND.push({ OR: subConditions });
                }
                continue;
            }

            const built = await buildCondition(key, value); // ✅ await
            mergeBuiltCondition(where, built);
            continue;
        }

        const built = await buildCondition(key, value); // ✅ await
        mergeBuiltCondition(where, built);
    }

    // 🔹 SORTING LOGIC
    let orderBy = await sanitizeOrderByForModel(modelName, sortBy, sortOrder);

    // ✅ Debug logging
    //console.log("🔍 constructFilter output:");
    //console.log("  sortBy:", sortBy);
    //console.log("  sortOrder:", sortOrder);
    //console.log("  orderBy:", JSON.stringify(orderBy, null, 2));

    return {
        where,
        orderBy,
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        ...(select ? { select } : {}),
        ...(include ? { include } : {}),
        ...(distinctField ? { distinct: distinctField } : {})
    };
}

const fetchById = ({ table }) => {
    return async (req) => {
        try {
            const lang = resolveLang(req);
            let { id } = req.params;
            if(/^\d+$/.test(id)) id = parseInt(id,10);

            const body = req.body || {};
            let { select, include, roleId, branchId, locationId, bookingBranchId, includeDeleted } = body;
            const isClientTableAccess = (table === 'MST_GBL_Client' || table === 'Client') && (req.user?.clientId === 1000 || req.user?.clientId === 1001);
            const isAssessmentAccess = table === 'ASM_Assessment_Header' && (req.user?.clientId === 1000 || req.user?.clientId === 1001);
            const isUserAccess = (table === 'MST_ADM_User' || table === 'User') && (req.user?.clientId === 1000 || req.user?.clientId === 1001);
            const isSuperUser = req.user?.role === "Super Admin" || req.user?.role === "SUPERADMIN" || req.user?.isSuperAdmin === true;
            const companyId = body.companyId !== undefined && body.companyId !== null 
                ? body.companyId 
                : (isSuperUser || isClientTableAccess || isAssessmentAccess || isUserAccess ? undefined : (req.headers?.company || req.headers?.companyid || req.user?.companyId));
            const clientId = body.clientId !== undefined && body.clientId !== null 
                ? body.clientId 
                : (isSuperUser || isClientTableAccess || isAssessmentAccess || isUserAccess ? undefined : req.user?.clientId);

            const where = { id };

            const modelFields = new Set(await getModelFieldNames(table));

            if (clientId !== undefined && modelFields.has('clientId')) {
                where.clientId = Array.isArray(clientId)
                    ? { in: clientId }
                    : clientId;
            }

            if (companyId !== undefined && companyId !== null && modelFields.has('companyId')) {

                const incoming = Array.isArray(companyId)
                    ? companyId
                    : [companyId];

                const validIds = incoming
                    .map(id => (id ? String(id).trim().toLowerCase() : ""))
                    .filter(id => id !== "");

                if (!where.AND) where.AND = [];

                const orConditions = [];

                if (validIds.length > 0) {
                    orConditions.push({ companyId: { in: validIds } });
                }

                if (incoming.some(id => !id || String(id).trim() === "")) {
                    orConditions.push({ companyId: null });
                    orConditions.push({ companyId: "" });
                }

                if (orConditions.length > 0) {
                    where.AND.push({ OR: orConditions });
                }
            }

            await applyScopedFieldFilter({ table, where, field: 'branchId', value: branchId });
            await applyScopedFieldFilter({ table, where, field: 'locationId', value: locationId });
            await applyScopedFieldFilter({ table, where, field: 'bookingBranchId', value: bookingBranchId });

            // ✅ NEW: Handle alias and role-based filtering for MST_GBL_GeneralCode
            if (table === 'MST_GBL_GeneralCode') {
                // Extract companyId from array if needed
                const targetCompanyId = Array.isArray(companyId)
                    ? companyId.find(id => id && String(id).trim() !== "")
                    : companyId;

                // Extract clientId from array if needed
                const targetClientId = Array.isArray(clientId)
                    ? clientId.find(id => id && id !== 1000)
                    : clientId;

                if (!where.AND) where.AND = [];

                // ✅ Show: Super Admin data (1000) + Client's own data + Data with alias
                // ✅ Role-based filtering (only applies to aliased data)
                if (roleId && targetCompanyId) {
                    where.AND.push({
                        OR: [
                            // Super Admin data (no role restriction)
                            { clientId: 1000 },
                            // Client's own data (no role restriction)
                            ...(targetClientId ? [{ clientId: targetClientId }] : []),
                            // Aliased data with role filtering
                            {
                                clientWiseGeneralCode: {
                                    some: {
                                        companyId: targetCompanyId,
                                        ...(targetClientId && { clientId: targetClientId }),
                                        OR: [
                                            // No roles defined (show to all)
                                            { clientWiseRole: { none: {} } },
                                            // Has matching role
                                            { clientWiseRole: { some: { roleId: roleId } } }
                                        ]
                                    }
                                }
                            }
                        ]
                    });
                }

                // ✅ Handle select vs include conflict (Prisma restriction)
                if (!select) {
                    // No select specified - use include
                    if (!include) include = {};
                    include.clientWiseGeneralCode = {
                        where: {
                            ...(targetCompanyId && { companyId: targetCompanyId }),
                            ...(targetClientId && { clientId: targetClientId })
                        },
                        include: {
                            clientWiseRole: {
                                include: {
                                    role: true
                                }
                            }
                        }
                    };
                } else {
                    // Select is being used - add clientWiseGeneralCode to select
                    if (typeof select === 'object' && !Array.isArray(select)) {
                        select.clientWiseGeneralCode = {
                            where: {
                                ...(targetCompanyId && { companyId: targetCompanyId }),
                                ...(targetClientId && { clientId: targetClientId })
                            },
                            select: {
                                id: true,
                                companyId: true,
                                clientId: true,
                                clientWiseRole: {
                                    select: {
                                        id: true,
                                        roleId: true,
                                        role: {
                                            select: {
                                                id: true,
                                                roleName: true,
                                                code: true
                                            }
                                        }
                                    }
                                }
                            }
                        };
                    }
                }
            }

            const scopedScope = getScopedCompanyAndClient({ companyId, clientId });

            ({ select, include } = applyGeoClientWiseInclude({
                table,
                companyId,
                clientId,
                select,
                include
            }));

            if (select) {
                select = await sanitizeSelectForModel(table, select, scopedScope);
            }
            if (include) {
                include = await sanitizeIncludeForModel(table, include, scopedScope);
            }

            await applyDefaultNotDeletedFilter({ table, where, includeDeleted });

            if (select && include) {
                select = {
                    ...select,
                    ...include
                };
                include = undefined;
            }

            const query = { where, ...(select ? { select } : {}), ...(include ? { include } : {}) };
            const data = await prisma[table].findFirst(query);

            if (!data) throw AppError.notFound(getLabel(lang, Label.DATA_NOT_FOUND));

            if (table === 'MST_GBL_Menu') {
                const menuTranslations = await prisma.MST_GBL_Translation.findMany({
                    where: {
                        entityType: 'MENU',
                        entityId: data.id,
                    },
                    select: {
                        languageCode: true,
                        value: true,
                    }
                });

                // Add translations as object: { hi: "डैशबोर्ड", fr: "Tableau de bord" }
                data.translations = menuTranslations.reduce((acc, tr) => {
                    acc[tr.languageCode] = tr.value;
                    return acc;
                }, {});
            }

            const translated = await getTranslatedFields({ table, entityId: data.id, languageCode: resolveLang(req) });
            Object.assign(data, translated);

            filterClientWiseCityInResult(data, companyId, clientId);

            return { message:"Data Get Successfully", data:{ data } };
        } catch (error) {
            const lang = resolveLang(req);
            commonErrorHandler(error, table, 'FetchById', lang, getLabel);
        }
    };
};

const fetchAllData = ({ table, fieldsToTranslate = ['name', 'continent', 'currency'] }) => {
    return async (req) => {
        try {

            const body = req.body || {};
            const { branchId, locationId, bookingBranchId, Excel, Csv, Pdf, roleId, includeDeleted } = body;
            const isClientTableAccess = (table === 'MST_GBL_Client' || table === 'Client') && (req.user?.clientId === 1000 || req.user?.clientId === 1001);
            const isAssessmentAccess = table === 'ASM_Assessment_Header' && (req.user?.clientId === 1000 || req.user?.clientId === 1001);
            const isUserAccess = (table === 'MST_ADM_User' || table === 'User') && (req.user?.clientId === 1000 || req.user?.clientId === 1001);
            const isSuperUser = req.user?.role === "Super Admin" || req.user?.role === "SUPERADMIN" || req.user?.isSuperAdmin === true;
            const companyId = body.companyId !== undefined && body.companyId !== null 
                ? body.companyId 
                : (isSuperUser || isClientTableAccess || isAssessmentAccess || isUserAccess ? undefined : (req.headers?.company || req.headers?.companyid || req.user?.companyId));
            const clientId = body.clientId !== undefined && body.clientId !== null 
                ? body.clientId 
                : (isSuperUser || isClientTableAccess || isAssessmentAccess || isUserAccess ? undefined : req.user?.clientId);
            const isNoPagination = req.body.pagination === false || req.body.all === true || req.body.limit === 0 || req.body.limit === -1 || req.body.limit === 'all';
            const isExport = Boolean(Excel || Csv || Pdf);
            const page = (isExport || isNoPagination) ? 1 : (req.body.page || 1);
            const limit = isExport ? DEFAULT_EXPORT_LIMIT : (isNoPagination ? undefined : (req.body.limit ? Number(req.body.limit) : 150));
            const skip = (isExport || isNoPagination) ? 0 : (Number(page) - 1) * Number(limit);

            if (isExport) {
                req.body.page = 1;
                req.body.limit = DEFAULT_EXPORT_LIMIT;
            }

            // Construct filters
            const filterOptions = await constructFilter(req.body || {}, table);
            let { where, orderBy, include, select, distinct } = filterOptions;

            const modelFields = new Set(await getModelFieldNames(table));

            // Handle clientId filtering
            if (clientId !== undefined && modelFields.has('clientId')) {
                where.clientId = Array.isArray(clientId) ? { in: clientId } : clientId;
            }

            if (req.body._rawWhere) {
                const { OR, AND, ...rest } = req.body._rawWhere;
                if (OR) where.OR = OR;
                if (AND) {
                    if (!where.AND) where.AND = [];
                    where.AND.push(...AND);
                }
                Object.assign(where, rest);
            }

            // Handle companyId filtering
            if (companyId !== undefined && companyId !== null && modelFields.has('companyId')) {

                const incoming = Array.isArray(companyId)
                    ? companyId
                    : [companyId];

                const validIds = incoming
                    .map(id => (id ? String(id).trim().toLowerCase() : ""))
                    .filter(id => id !== "");

                if (!where.AND) where.AND = [];

                const orConditions = [];

                if (validIds.length > 0) {
                    orConditions.push({ companyId: { in: validIds } });
                }

                if (incoming.some(id => !id || String(id).trim() === "")) {
                    orConditions.push({ companyId: null });
                    orConditions.push({ companyId: "" });
                }

                if (orConditions.length > 0) {
                    where.AND.push({ OR: orConditions });
                }
            }

            await applyScopedFieldFilter({ table, where, field: 'locationId', value: locationId });
            await applyScopedFieldFilter({ table, where, field: 'bookingBranchId', value: bookingBranchId });
            await applyScopedFieldFilter({ table, where, field: 'branchId', value: branchId });

            // ✅ NEW: Handle alias and role-based filtering for MST_GBL_GeneralCode
            if (table === 'MST_GBL_GeneralCode') {
                // Extract companyId from array if needed
                const targetCompanyId = Array.isArray(companyId)
                    ? companyId.find(id => id && String(id).trim() !== "")
                    : companyId;

                // Extract clientId from array if needed
                const targetClientId = Array.isArray(clientId)
                    ? clientId.find(id => id && id !== 1000)
                    : clientId;

                if (!where.AND) where.AND = [];

                // ✅ Show: Super Admin data (1000) + Client's own data + Data with alias
                // ✅ Role-based filtering (only applies to aliased data)
                if (roleId && targetCompanyId) {
                    where.AND.push({
                        OR: [
                            // Super Admin data (no role restriction)
                            { clientId: 1000 },
                            // Client's own data (no role restriction)
                            ...(targetClientId ? [{ clientId: targetClientId }] : []),
                            // Aliased data with role filtering
                            {
                                clientWiseGeneralCode: {
                                    some: {
                                        companyId: targetCompanyId,
                                        ...(targetClientId && { clientId: targetClientId }),
                                        OR: [
                                            // No roles defined (show to all)
                                            { clientWiseRole: { none: {} } },
                                            // Has matching role
                                            { clientWiseRole: { some: { roleId: roleId } } }
                                        ]
                                    }
                                }
                            }
                        ]
                    });
                }

                // ✅ Handle select vs include conflict (Prisma restriction)
                if (!select) {
                    // No select specified - use include
                    if (!include) include = {};
                    include.clientWiseGeneralCode = {
                        where: {
                            ...(targetCompanyId && { companyId: targetCompanyId }),
                            ...(targetClientId && { clientId: targetClientId })
                        },
                        include: {
                            clientWiseRole: {
                                include: {
                                    role: true
                                }
                            }
                        }
                    };
                } else {
                    // Select is being used - add clientWiseGeneralCode to select
                    if (typeof select === 'object' && !Array.isArray(select)) {
                        select.clientWiseGeneralCode = {
                            where: {
                                ...(targetCompanyId && { companyId: targetCompanyId }),
                                ...(targetClientId && { clientId: targetClientId })
                            },
                            select: {
                                id: true,
                                companyId: true,
                                clientId: true,
                                clientWiseRole: {
                                    select: {
                                        id: true,
                                        roleId: true,
                                        role: {
                                            select: {
                                                id: true,
                                                roleName: true,
                                                code: true
                                            }
                                        }
                                    }
                                }
                            }
                        };
                    }
                }
            }

            const scopedScope = getScopedCompanyAndClient({ companyId, clientId });

            ({ select, include } = applyGeoClientWiseInclude({
                table,
                companyId,
                clientId,
                select,
                include
            }));

            if (select && Object.keys(select).length > 0) {
                select = await sanitizeSelectForModel(table, select, scopedScope);
                include = undefined;
            } else {
                select = undefined;
                if (include) {
                    include = await sanitizeIncludeForModel(table, include, scopedScope);
                }
            }

            await applyDefaultNotDeletedFilter({ table, where, includeDeleted });

            req._masterCreatorWhere = where;

            let data, totalRecords;

            // ✅ Enhanced debug logging
            //console.log("📊 Query Details:");
            //console.log("  Table:", table);
            //console.log("  Where:", JSON.stringify(where, null, 2));
            //console.log("  OrderBy:", JSON.stringify(orderBy, null, 2));
            //console.log("  Skip:", skip, "Take:", Number(limit));

            // If distinct query is needed
            if (distinct) {
                const distinctFields = Array.isArray(distinct) ? distinct : [distinct];
                data = await prisma[table].findMany({
                    distinct: distinctFields,
                    select: select || Object.fromEntries(distinctFields.map(f => [f, true])),
                    where,
                    orderBy,
                    include,
                });

                totalRecords = data.length;
            } else {
                // ✅ Ensure orderBy is not undefined
                if (!orderBy || Object.keys(orderBy).length === 0) {
                    orderBy = { createdAt: 'desc' };
                }

                // Otherwise, perform normal query with pagination
                [data, totalRecords] = await Promise.all([
                    prisma[table].findMany({
                        ...(isNoPagination ? {} : { skip, take: Number(limit) }),
                        where,
                        orderBy,
                        include,
                        select,
                    }),
                    prisma[table].count({ where })
                ]);
            }

            // ✅ Verify sorting in results
            if (data.length > 0) {
                const sortField = typeof req.body.sortBy === 'string' ? req.body.sortBy : 'createdAt';
                //console.log("🔍 First 3 values:", data.slice(0, 3).map(d => d[sortField]));
                //console.log("🔍 Last 3 values:", data.slice(-3).map(d => d[sortField]));
            }

            if (table === 'MST_GBL_Menu' && data.length > 0) {
                // translations not needed in search list — skipped intentionally
            }

            // Handle translations if needed
            const languageCode = resolveLang(req);
            if (languageCode && languageCode !== 'en' && fieldsToTranslate.length) {
                const ids = data.map(item => item.id);
                const allTranslations = await prisma.MST_GBL_Translation.findMany({
                    where: { entityType: table, entityId: { in: ids }, languageCode },
                });
                const translationMap = Object.fromEntries(
                    allTranslations.map(tr => [`${tr.entityId}.${tr.key}`, tr.value])
                );

                data.forEach(item => {
                    fieldsToTranslate.forEach(field => {
                        const translated = translationMap[`${item.id}.${field}`];
                        if (translated) item[field] = translated;
                    });
                });
            }

            if (Excel) return exportTableReport({ format: 'excel', data, req, table });
            if (Csv) return exportTableReport({ format: 'csv', data, req, table });
            if (Pdf) return exportTableReport({ format: 'pdf', data, req, table });

            filterClientWiseCityInResult(data, companyId, clientId);

            return {
                message:"Data loaded",
                data:{
                    data,
                    totalRecords,
                    totalPages: isNoPagination ? 1 : Math.ceil(totalRecords / Number(limit)),
                    currentPage: isNoPagination ? 1 : Number(page)
                }
            };
        } catch (error) {
            const lang = resolveLang(req);
            commonErrorHandler(error, table, 'FetchAllData', lang, getLabel);
        }
    };
};

const addData = ({ table }) => {
    return async (req) => {
        const lang = resolveLang(req);
        try {
            req.body.createdBy = req.user?.name || "System";
            req.body.clientId = req.body.clientId !== undefined ? req.body.clientId : (req.user?.clientId ?? 1000);
            req.body.createdByRole = req.user?.role;
            req.body.createdById = req.user?.id;

            const {translations, ...mainData} = req.body;
            let requestedCompanyIds = [];

            // Auto-generate codes based on table
            const tableCodeMap = {
                'MST_OPS_GHU': ['GHU', 'code' , true , true],
                'MST_FLT_Equipment': ['EQP', 'code',true , true],
                'MST_GBL_Role': ['R', 'code' , true , true],
                'MST_FLT_Oem': ['OEM', 'code', true,true],
                'MST_INV_Item': ['ITEM', 'itemId' , true , true],
                'MST_CC_BillingParty': ['BP', 'code',true,true],
                'MST_INV_Item_Group': ['IG', 'itemGroupCode',true ,true],
                'MST_INV_Item_Sub_Group': ['ISG', 'itemSubGroupCode',true ,true],
                'MST_OPS_Instruction': ['INST', 'code', true,true],
                'MST_GBL_Department': ['DEPT', 'code',true ,true],
                'MST_FLT_Driver' : ['DRIVER', 'code' , true , true],
                'MST_OPS_Consignor_Consignee':[ 'CNS', 'code' , true , true],
                'MST_OPS_Process': ['PROC', 'code', true , true],
                'MST_OPS_SubProcess': ['SUBPROC', 'code', true , true],
                'MST_ADM_Employee':['EMP','employeeCode',true,true]
            };

            if (table in tableCodeMap) {
                const [prefix, field, nameCode] = tableCodeMap[table];
                mainData[field] = await commonUtil.autoGenerateCode(table, prefix, field, mainData.clientId ?? req.body.clientId ?? req.user?.clientId ?? 1000 , req.body.companyId);
                if (nameCode) mainData.nameCode = mainData.name + " (" + mainData[field] + ")";
            }
            if (table === 'MST_OPS_GHU') {
                if (mainData.internalLength > mainData.externalLength || mainData.internalWidth > mainData.externalWidth || mainData.internalHeight > mainData.externalHeight)
                    throw AppError.badRequest(getLabel(lang, Label.INVALID_GHU_DIMENSIONS));
                if (mainData.tareWeight > mainData.maxWeight) throw AppError.badRequest(getLabel(lang, Label.INVALID_GHU_WEIGHT));
                mainData.nameCode = mainData.name + " (" + mainData.code + ")";
            }

            if(table === 'MST_ADM_Employee'){
                mainData.nameCode = mainData.fullName + " (" + mainData.employeeCode + ")";
            }

            if (table === 'MST_INV_Item') {
                mainData.nameCode = mainData.itemName + " (" + mainData.itemId + ")";

            }else if (table === 'MST_INV_Item_Group') {
                mainData.nameCode = mainData.itemGroupName + " (" + mainData.itemGroupCode + ")";

            }else if (table === 'MST_INV_Item_Sub_Group') {
                mainData.nameCode = mainData.itemSubGroupName + " (" + mainData.itemSubGroupCode + ")";
            }
            else if (table === 'MST_GBL_Role') {
                mainData.nameCode = mainData.roleName + " (" + mainData.code + ")";
            }else if (table === 'MST_ADM_Branch') {
                mainData.nameCode = mainData.branchName + " (" + mainData.branchCode + ")";
            }

            const modelFields = new Set(await getModelFieldNames(table));
            if (!modelFields.has('nameCode')) {
                delete mainData.nameCode;
            }

            const result = await prisma.$transaction(async (tx) => {
                const createdRecord = await tx[table].create({data: mainData});

                if (table === 'MST_ADM_User' && requestedCompanyIds.length > 0) {
                    const userCompanyData = requestedCompanyIds.map(companyId => ({
                        userId: createdRecord.id,
                        companyId,
                        clientId: req.user?.clientId ?? 1000,
                        createdByRole: req.user?.role,
                        createdById: req.user?.id,
                        createdBy: req.user?.name || "System"
                    }));
                    await tx.MST_ADM_User_Company.createMany({data: userCompanyData, skipDuplicates: true});
                }

                if (translations) {
                    const newTranslations = translations.map(tr => ({
                        ...tr,
                        entityType: table,
                        entityId: createdRecord.id,
                        clientId: req.user?.clientId ?? 1000,
                        createdBy: req.user?.name || "System",
                        createdByRole: req.user?.role,
                        createdById: req.user?.id
                    }));
                    await tx.MST_GBL_Translation.createMany({data: newTranslations});
                }

                return createdRecord;
            });

            return {message: "Data Create Successfully", data: result};

        } catch (error) {
            const lang = resolveLang(req);
            commonErrorHandler(error, table, 'AddData', lang, getLabel);
        }
    }
};

const updateData = ({ table }) => {
    return async (req) => {
        try {
            if(req.body.id){
                delete req.body.id;
            }
            const lang = resolveLang(req);
            let { id } = req.params;
            if (/^\d+$/.test(id)) id = parseInt(id, 10);

            const existing = await prisma[table].findUnique({ where: { id } });
            if (!existing) throw AppError.notFound(getLabel(lang, Label.DATA_NOT_FOUND));

            if(!(req.body && req.body.allowed)){
                const isClientAllowed = existing.clientId === req.user.clientId ||
                    (req.user.role === "Super Admin" || req.user.role === "SUPERADMIN" || req.user.isSuperAdmin === true) ||
                    ((req.user.clientId === 1000 || req.user.clientId === 1001) && (existing.clientId === 1000 || existing.clientId === 1001)) ||
                    ((table === 'MST_GBL_Client' || table === 'Client' || table === 'ASM_Assessment_Header' || table === 'MST_ADM_User' || table === 'User') && (req.user.clientId === 1000 || req.user.clientId === 1001));
                if (!isClientAllowed) throw AppError.forbidden(getLabel(lang, Label.UNAUTHORIZED_UPDATE));
            }

            if(req.body && req.body.allowed){
                delete req.body.allowed;
            }

            await createLog({ table })(req);

            const { translations, companyIds = [], ...mainData } = req.body;
            const hasMainUpdate = Object.keys(mainData).length > 0;

            const modelFields = new Set(await getModelFieldNames(table));

            const result = await prisma.$transaction(async (tx) => {
                let updated = existing;

                if (hasMainUpdate) {
                    mainData.updateBy = req.user?.name || 'System';
                    mainData.updateAt = new Date();

                    if(existing.name && existing.code && modelFields.has('nameCode')){
                        mainData.nameCode = (mainData.name || existing.name) + " (" + (mainData.code || existing.code) + ")";
                    }

                    if(table === 'MST_ADM_Employee' && modelFields.has('nameCode')){
                        mainData.nameCode = mainData.fullName + " (" + existing.employeeCode + ")";
                    }

                    if (table === 'MST_INV_Item' && modelFields.has('nameCode')) {
                        mainData.nameCode = mainData.itemName + " (" + existing.itemId + ")";

                    }else if (table === 'MST_INV_Item_Group' && modelFields.has('nameCode')) {
                        mainData.nameCode = mainData.itemGroupName + " (" + existing.itemGroupCode + ")";

                    }else if (table === 'MST_INV_Item_Sub_Group' && modelFields.has('nameCode')) {
                        mainData.nameCode = mainData.itemSubGroupName + " (" + existing.itemSubGroupCode + ")";
                    }
                    else if (table === 'MST_GBL_Role' && modelFields.has('nameCode')) {
                        mainData.nameCode = mainData.roleName + " (" + existing.code + ")";
                    }else if (table === 'MST_ADM_Branch' && modelFields.has('nameCode')) {
                        mainData.nameCode = mainData.branchName + " (" + (mainData.branchCode || existing.branchCode) + ")";
                    }

                    if (!modelFields.has('nameCode')) {
                        delete mainData.nameCode;
                    }

                    updated = await tx[table].update({ where: { id }, data: mainData });
                }

                if (translations) {
                    await tx.MST_GBL_Translation.deleteMany({ where: { entityType: table, entityId: id } });
                    const newTranslations = translations.map(tr => ({
                        ...tr,
                        entityType: table,
                        entityId: id,
                        clientId: req.user?.clientId ?? 1000,
                        createdBy: req.user?.name || "System",
                        createdByRole: req.user?.role,
                        createdById: req.user?.id,
                    }));
                    await tx.MST_GBL_Translation.createMany({ data: newTranslations });
                }

                if (table === 'MST_ADM_User' && companyIds.length > 0) {
                    const companies = await tx.MST_ADM_Company.findMany({
                        where: { id: { in: companyIds } },
                        select: { id: true },
                    });
                    if (companies.length !== companyIds.length) throw AppError.notFound(getLabel(lang, Label.COMPANY_NOT_FOUND));

                    const mappings = companyIds.map(companyId => ({
                        userId: id,
                        companyId,
                        clientId: req.user?.clientId ?? 1000,
                        createdByRole: req.user?.role,
                        createdById: req.user?.id,
                        createdBy: req.user?.name || "System",
                    }));

                    await tx.MST_ADM_User_Company.deleteMany({ where: { userId: id } });
                    await tx.MST_ADM_User_Company.createMany({ data: mappings, skipDuplicates: true });
                }

                return updated;
            });

            return { message: "Data Update Successfully", data: result };

        } catch (error) {
            const lang = resolveLang(req);
            commonErrorHandler(error, table, 'UpdateData', lang, getLabel);
        }
    };
};

const createLog = ({ table }) => {
    return async (req) => {
        let { id } = req.params;
        if (/^\d+$/.test(id)) id = parseInt(id, 10);

        const newData = req.body;

        // 1️⃣ Fetch old record
        const oldData = await prisma[table].findUnique({ where: { id } });
        const logs = [];

        const TableName = tableSettingMap[table];

        // 2️⃣ Fetch ChangeLogConfig for this table
        const config = await prisma.CFG_Audit_Log_Config.findFirst({
            where: { tableName: TableName }
        });

        // Extract fields from config
        let configuredFields = null;
        if (config?.logFields && Array.isArray(config.logFields)) {
            configuredFields = config.logFields.map(f => f.field);
            // ["accountHead.headName", "accountGroup.groupName", "branch.nameCode"]
        }

        // Helper: Get nested value from dot-notation
        const getNested = (obj, path) => {
            return path.split(".").reduce((acc, key) => acc?.[key], obj);
        };

        // Helper: Set nested value for logging pretty fieldName output
        const getTopLevelKey = (field) => field.split(".")[0];

        // 3️⃣ Logging Logic
        if (configuredFields?.length) {
            // 🔥 CONFIG MODE → Only compare configured fields
            for (const field of configuredFields) {
                const oldValue = getNested(oldData, field);
                const newValue = getNested(newData, field);

                if (newValue === undefined) continue;

                const oldVal = oldValue === undefined ? null : oldValue;
                const newVal = newValue === undefined ? null : newValue;

                if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
                    logs.push({
                        moduleName: table,
                        screenName: table,
                        changeSource: "API",
                        recordId: id,
                        fieldName: field,          // dot notation kept
                        oldValue: oldVal,
                        newValue: newVal,
                        changedBy: req.user?.name || "System",
                        clientId: req.user?.clientId || null,
                        changedAt: new Date(),
                        createdByRole: req.user?.role,
                        createdById: req.user?.id,
                    });
                }
            }
        } else {
            // 🔄 NO CONFIG → Do your existing full comparison
            for (const key of Object.keys(newData)) {
                const oldValue = oldData ? oldData[key] : null;
                const newValue = newData[key];

                if (newValue === undefined) continue;

                if (Array.isArray(newValue) && Array.isArray(oldValue)) {
                    newValue.forEach((item, index) => {
                        const oldItem = oldValue[index] || {};
                        Object.keys(item).forEach(field => {
                            if (item[field] !== undefined && item[field] !== oldItem[field]) {
                                logs.push({
                                    moduleName: table,
                                    screenName: table,
                                    changeSource: "API",
                                    recordId: id,
                                    fieldName: field,
                                    oldValue: oldItem[field] === undefined ? null : oldItem[field],
                                    newValue: item[field],
                                    changedBy: req.user?.name || "System",
                                    clientId: req.user?.clientId || null,
                                    changedAt: new Date(),
                                    createdByRole: req.user?.role,
                                    createdById: req.user?.id,
                                });
                            }
                        });
                    });
                } else {
                    const oldVal = oldValue === undefined ? null : oldValue;
                    const newVal = newValue === undefined ? null : newValue;
                    if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
                        logs.push({
                            moduleName: table,
                            screenName: table,
                            changeSource: "API",
                            recordId: id,
                            fieldName: key,
                            oldValue: oldVal,
                            newValue: newVal,
                            changedBy: req.user?.name || "System",
                            clientId: req.user?.clientId || null,
                            changedAt: new Date(),
                            createdByRole: req.user?.role,
                            createdById: req.user?.id,
                        });
                    }
                }
            }
        }

        // 4️⃣ Create logs if any
        if (logs.length > 0) {
            await prisma.SU_Audit_Log.createMany({ data: logs });
        }
    };
};

const softDeleteData = ({ table, operationName = 'SoftDeleteData' }) => {
    return async (req) => {
        try {
            const lang = resolveLang(req);
            const softDeleteMeta = await getSoftDeleteFieldMeta(table);
            const ids = extractDeleteIds(req);

            if (ids.length === 0) throw AppError.badRequest(getLabel(lang, Label.INVALID_ID_LIST));

            if (!softDeleteMeta.hasDeleted) {
                throw AppError.badRequest(`${table} does not support soft delete yet`);
            }

            const existingWhere = await applyDefaultNotDeletedFilter({
                table,
                where: { id: { in: ids } }
            });

            const existingRecords = await prisma[table].findMany({
                where: existingWhere,
                select: { id: true, clientId: true },
            });

            if (existingRecords.length === 0) throw AppError.notFound(getLabel(lang, Label.DATA_NOT_FOUND));

            if (!(table === "Client" && req.user.role === "Super Admin")) {
                const isClientAllowed = (recClientId) => 
                    recClientId === req.user.clientId ||
                    (req.user.role === "Super Admin" || req.user.role === "SUPERADMIN" || req.user.isSuperAdmin === true) ||
                    ((req.user.clientId === 1000 || req.user.clientId === 1001) && (recClientId === 1000 || recClientId === 1001)) ||
                    ((table === 'MST_GBL_Client' || table === 'Client' || table === 'ASM_Assessment_Header' || table === 'MST_ADM_User' || table === 'User') && (req.user.clientId === 1000 || req.user.clientId === 1001));
                const unauthorized = existingRecords.find(rec => !isClientAllowed(rec.clientId));
                if (unauthorized) throw AppError.forbidden(getLabel(lang, Label.UNAUTHORIZED_DELETE));
            }

            const data = { deleted: true };

            if (softDeleteMeta.hasDeletedBy) {
                data.deletedBy = req.user?.name || "System";
            }

            if (softDeleteMeta.hasDeletedAt) {
                data.deletedAt = new Date();
            }

            if (softDeleteMeta.hasIsActive) {
                data.isActive = false;
            }

            if (softDeleteMeta.hasActive) {
                data.active = false;
            }

            const result = await prisma[table].updateMany({
                where: existingWhere,
                data
            });

            return { message: "Data Deleted Successfully", data: result };

        } catch (error) {
            const lang = resolveLang(req);
            commonErrorHandler(error, table, operationName, lang, getLabel);
        }
    };
};

const deleteData = ({ table }) => softDeleteData({ table, operationName: 'DeleteData' });

module.exports = (config) => ({
    fetchAllData: fetchAllData(config),
    fetchById: fetchById(config),
    addData: addData(config),
    deleteData: deleteData(config),
    updateData: updateData(config),
    createLog: createLog(config),
    softDeleteData: softDeleteData(config)
});






