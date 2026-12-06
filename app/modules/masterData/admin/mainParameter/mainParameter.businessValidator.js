'use strict';

const commonUtil = require('../../../../shared/helpers/commonUtil');

function isBlank(value) {
    return value === undefined || value === null || value === '' || String(value).trim() === '';
}

function normalizeKey(value) {
    return isBlank(value) ? null : String(value).trim().toLowerCase();
}

function isUuid(value) {
    if (typeof value !== 'string') return false;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}

function parseBoolean(value, defaultValue = false) {
    if (isBlank(value)) return defaultValue;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value === 1;
    const str = String(value).trim().toLowerCase();
    if (['yes', 'true', '1', 'y'].includes(str)) return true;
    if (['no', 'false', '0', 'n'].includes(str)) return false;
    return defaultValue;
}

function collectKeys(rows, field) {
    return Array.from(new Set(
        (rows || [])
            .map((row) => (row?.data ? row.data[field] : row[field]))
            .filter((value) => !isBlank(value))
            .map((v) => String(v).trim())
    ));
}

async function buildMainParameterBusinessCache(rows, context, db) {
    const clientId = context.clientId;
    const companyId = context.companyId;
    const dataRows = rows || [];

    const parameterCodes = collectKeys(dataRows, 'parameterCode');

    // Collect all Quick Code search terms across the remaining quick code columns
    const quickCodeFields = [
        'mainParameter', 'mainParameterId',
        'parameterType', 'parameterTypeId',
        'domain', 'domainId',
        'apiSource', 'apiSourceId',
        'responseType', 'responseTypeId',
        'source', 'sourceId',
        'overallGroupingValue', 'overallGroupingValueId',
        'specialCommodityValue', 'specialCommodityValueId',
        'productCategory', 'productCategoryId'
    ];

    const allTerms = new Set();
    quickCodeFields.forEach((field) => {
        collectKeys(dataRows, field).forEach((term) => allTerms.add(term));
    });

    const termList = Array.from(allTerms);

    // Fetch matching General Codes by ID, codeValue, or codeDescription
    const uuidTerms = termList.filter(isUuid);
    const textTerms = termList.filter((t) => !isUuid(t));

    const orClauses = [];
    if (uuidTerms.length) orClauses.push({ id: { in: uuidTerms } });
    if (textTerms.length) {
        orClauses.push({ codeValue: { in: textTerms, mode: 'insensitive' } });
        orClauses.push({ description: { in: textTerms, mode: 'insensitive' } });
    }

    // Service terms (MST_OPS_Service)
    const serviceTerms = collectKeys(dataRows, 'service').concat(collectKeys(dataRows, 'serviceId'));
    const serviceUuidTerms = serviceTerms.filter(isUuid);
    const serviceTextTerms = serviceTerms.filter((t) => !isUuid(t));
    const serviceOrClauses = [];
    if (serviceUuidTerms.length) serviceOrClauses.push({ id: { in: serviceUuidTerms } });
    if (serviceTextTerms.length) {
        serviceOrClauses.push({ serviceCode: { in: serviceTextTerms, mode: 'insensitive' } });
        serviceOrClauses.push({ nameCode: { in: serviceTextTerms, mode: 'insensitive' } });
        serviceOrClauses.push({ serviceName: { codeValue: { in: serviceTextTerms, mode: 'insensitive' } } });
    }

    // Sub Service terms (MST_OPS_Sub_Service)
    const subServiceTerms = collectKeys(dataRows, 'subService').concat(collectKeys(dataRows, 'subServiceId'));
    const subServiceUuidTerms = subServiceTerms.filter(isUuid);
    const subServiceTextTerms = subServiceTerms.filter((t) => !isUuid(t));
    const subServiceOrClauses = [];
    if (subServiceUuidTerms.length) subServiceOrClauses.push({ id: { in: subServiceUuidTerms } });
    if (subServiceTextTerms.length) {
        subServiceOrClauses.push({ name: { in: subServiceTextTerms, mode: 'insensitive' } });
    }

    const [generalCodes, existingParameters, services, subServices] = await Promise.all([
        orClauses.length
            ? db.MST_GBL_GeneralCode.findMany({
                where: {
                    deleted: false,
                    OR: orClauses
                },
                select: { id: true, codeType: true, codeValue: true, description: true }
            })
            : [],
        parameterCodes.length
            ? db.MST_ADM_MainParameter.findMany({
                where: {
                    deleted: false,
                    ...(clientId ? { clientId } : {}),
                    parameterCode: { in: parameterCodes, mode: 'insensitive' }
                },
                select: { id: true, parameterCode: true }
            })
            : [],
        serviceOrClauses.length
            ? db.MST_OPS_Service.findMany({
                where: {
                    deleted: false,
                    OR: serviceOrClauses
                },
                select: {
                    id: true,
                    serviceCode: true,
                    nameCode: true,
                    serviceName: { select: { codeValue: true } }
                }
            })
            : [],
        subServiceOrClauses.length
            ? db.MST_OPS_Sub_Service.findMany({
                where: {
                    deleted: false,
                    OR: subServiceOrClauses
                },
                select: { id: true, name: true, serviceMasterId: true }
            })
            : []
    ]);

    const generalCodeMap = new Map();
    generalCodes.forEach((gc) => {
        generalCodeMap.set(gc.id.toLowerCase(), gc.id);
        if (gc.codeValue) generalCodeMap.set(gc.codeValue.trim().toLowerCase(), gc.id);
        if (gc.description) generalCodeMap.set(gc.description.trim().toLowerCase(), gc.id);
    });

    const serviceMap = new Map();
    services.forEach((s) => {
        serviceMap.set(s.id.toLowerCase(), s.id);
        if (s.serviceCode) serviceMap.set(s.serviceCode.trim().toLowerCase(), s.id);
        if (s.nameCode) serviceMap.set(s.nameCode.trim().toLowerCase(), s.id);
        if (s.serviceName?.codeValue) serviceMap.set(s.serviceName.codeValue.trim().toLowerCase(), s.id);
    });

    const subServiceMap = new Map();
    subServices.forEach((ss) => {
        subServiceMap.set(ss.id.toLowerCase(), ss.id);
        if (ss.name) subServiceMap.set(ss.name.trim().toLowerCase(), ss.id);
    });

    const existingCodes = new Set();
    existingParameters.forEach((p) => {
        if (p.parameterCode) existingCodes.add(p.parameterCode.trim().toLowerCase());
    });

    return { generalCodeMap, serviceMap, subServiceMap, existingCodes };
}

function resolveGeneralCodeId(val, cacheMap) {
    if (isBlank(val)) return null;
    const key = String(val).trim().toLowerCase();
    if (cacheMap.has(key)) return cacheMap.get(key);
    if (isUuid(val)) return val.trim();
    return null;
}

async function validateMainParameterBusinessRows(rows, context, db, options = {}) {
    if (!rows?.length) return [];

    const cache = await buildMainParameterBusinessCache(rows, context, db);
    const seenCodes = new Set();
    const duplicatedCodes = new Set();

    let generatedCount = 0;

    for (const row of rows) {
        const data = row.data || {};

        if (isBlank(data.parameterCode)) {
            generatedCount += 1;
            const baseCode = await commonUtil.autoGenerateCode(
                'MST_ADM_MainParameter',
                'PARAM',
                'parameterCode',
                context.clientId,
                context.companyId
            );
            data.parameterCode = generatedCount > 1 ? `${baseCode}-${generatedCount}` : baseCode;
        }

        const normCode = normalizeKey(data.parameterCode);
        if (normCode) {
            if (seenCodes.has(normCode)) duplicatedCodes.add(normCode);
            seenCodes.add(normCode);
        }
    }

    return rows.map((row) => {
        const data = row.data || {};
        const errors = [];
        const payload = {};

        // Parameter Code
        payload.parameterCode = data.parameterCode;
        const normCode = normalizeKey(data.parameterCode);
        if (normCode && options.checkDuplicate !== false) {
            if (duplicatedCodes.has(normCode)) {
                errors.push(`Parameter Code "${data.parameterCode}" is duplicated within this upload file`);
            } else if (cache.existingCodes.has(normCode)) {
                errors.push(`Parameter Code "${data.parameterCode}" already exists in the system`);
            }
        }

        // Quick Code 1: Main Parameter
        const mainParamVal = data.mainParameterId || data.mainParameter;
        payload.mainParameterId = resolveGeneralCodeId(mainParamVal, cache.generalCodeMap);

        // Sub Parameter
        payload.subParameter = isBlank(data.subParameter) ? null : String(data.subParameter).trim();

        // Weightage (%)
        if (!isBlank(data.weightage)) {
            const num = Number(data.weightage);
            payload.weightage = isNaN(num) ? 0 : num;
        } else {
            payload.weightage = null;
        }

        // Quick Code 2: Parameter Type
        const paramTypeVal = data.parameterTypeId || data.parameterType;
        payload.parameterTypeId = resolveGeneralCodeId(paramTypeVal, cache.generalCodeMap);

        // Parameter Assessment
        payload.parameterAssessment = isBlank(data.parameterAssessment) ? null : String(data.parameterAssessment).trim();

        // Last Date Amendment
        if (!isBlank(data.lastDateAmendment)) {
            const d = new Date(data.lastDateAmendment);
            payload.lastDateAmendment = isNaN(d.getTime()) ? null : d;
        } else {
            payload.lastDateAmendment = null;
        }

        // Hint For Parameter
        payload.hintForParameter = isBlank(data.hintForParameter) ? null : String(data.hintForParameter).trim();

        // Quick Code 3: Domain
        const domainVal = data.domainId || data.domain;
        payload.domainId = resolveGeneralCodeId(domainVal, cache.generalCodeMap);

        // Country & State
        payload.country = isBlank(data.country) ? null : String(data.country).trim();
        payload.state = isBlank(data.state) ? null : String(data.state).trim();

        // Mandatory
        payload.mandatory = parseBoolean(data.mandatory, false);

        // Quick Code 4: Api Source
        const apiSourceVal = data.apiSourceId || data.apiSource;
        payload.apiSourceId = resolveGeneralCodeId(apiSourceVal, cache.generalCodeMap);

        // Api Url
        payload.apiUrl = isBlank(data.apiUrl) ? null : String(data.apiUrl).trim();

        // Quick Code 5: Response Type
        const responseTypeVal = data.responseTypeId || data.responseType;
        payload.responseTypeId = resolveGeneralCodeId(responseTypeVal, cache.generalCodeMap);

        // Response Options
        if (Array.isArray(data.responseOptions)) {
            payload.responseOptions = data.responseOptions
                .map((opt) => (typeof opt === 'string' ? opt.trim() : String(opt || '').trim()))
                .filter((opt) => opt !== '');
        } else if (!isBlank(data.responseOptions)) {
            payload.responseOptions = String(data.responseOptions)
                .split(',')
                .map((opt) => opt.trim())
                .filter((opt) => opt !== '');
        } else {
            payload.responseOptions = [];
        }

        // Service (from MST_OPS_Service)
        const serviceVal = data.serviceId || data.service;
        payload.serviceId = resolveGeneralCodeId(serviceVal, cache.serviceMap);

        // Sub Service (from MST_OPS_Sub_Service)
        const subServiceVal = data.subServiceId || data.subService;
        payload.subServiceId = resolveGeneralCodeId(subServiceVal, cache.subServiceMap);

        // Applicable Booleans
        payload.auditTaskApplicable = parseBoolean(data.auditTaskApplicable, false);
        payload.dataAnalysisApplicable = parseBoolean(data.dataAnalysisApplicable, false);
        payload.complianceAmendments = parseBoolean(data.complianceAmendments, false);

        // Quick Code 8: Source
        const sourceVal = data.sourceId || data.source;
        payload.sourceId = resolveGeneralCodeId(sourceVal, cache.generalCodeMap);

        // Quick Code 9: Overall Grouping Value
        const overallGroupingVal = data.overallGroupingValueId || data.overallGroupingValue;
        payload.overallGroupingValueId = resolveGeneralCodeId(overallGroupingVal, cache.generalCodeMap);

        // Transport & Warehouse
        payload.transport = parseBoolean(data.transport, false);
        payload.warehouse = parseBoolean(data.warehouse, false);

        // Access Data From API
        payload.accessDataFromApi = isBlank(data.accessDataFromApi) ? null : parseBoolean(data.accessDataFromApi, false);

        // Questions
        payload.questions = isBlank(data.questions) ? null : String(data.questions).trim();

        // Standard Mandatory
        payload.standardMandatory = isBlank(data.standardMandatory) ? null : parseBoolean(data.standardMandatory, false);

        // Quick Code 10: Special Commodity Value
        const specialCommodityVal = data.specialCommodityValueId || data.specialCommodityValue;
        payload.specialCommodityValueId = resolveGeneralCodeId(specialCommodityVal, cache.generalCodeMap);

        // Quick Code 11: Product Category
        const productCategoryVal = data.productCategoryId || data.productCategory;
        payload.productCategoryId = resolveGeneralCodeId(productCategoryVal, cache.generalCodeMap);

        // Active Status
        payload.isActive = parseBoolean(data.isActive ?? data.activeStatus, true);

        return {
            rowIndex: row.rowIndex,
            errors,
            proceedData: errors.length ? null : { ...payload }
        };
    });
}

module.exports = {
    validateMainParameterBusinessRows
};
