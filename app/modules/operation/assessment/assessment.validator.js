'use strict';

const AppError = require('../../../shared/errors/AppError');

const extractId = (val) => {
    if (!val) return null;
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'object' && val.id && typeof val.id === 'string' && val.id.trim()) {
        return val.id.trim();
    }
    return null;
};

const parseAssessmentPayload = (body = {}) => {
    let parsed = body;
    if (typeof body === 'string') {
        try {
            parsed = JSON.parse(body);
        } catch (_) {
            throw AppError.badRequest('Invalid assessment payload JSON');
        }
    } else if (body?.data) {
        try {
            parsed = typeof body.data === 'string' ? JSON.parse(body.data) : body.data;
        } catch (_) {
            throw AppError.badRequest('Invalid assessment payload JSON');
        }
    }

    if (parsed && typeof parsed.parameters === 'string') {
        try {
            parsed.parameters = JSON.parse(parsed.parameters);
        } catch (_) {}
    }
    if (parsed && typeof parsed.parameter === 'string') {
        try {
            parsed.parameter = JSON.parse(parsed.parameter);
        } catch (_) {}
    }

    if (Array.isArray(parsed)) {
        return parsed;
    }

    const payload = { ...parsed };

    // Normalize IDs whether sent as demandedBy, demandedById, or { id: "..." }
    payload.materialGroupId = extractId(payload.materialGroupId || payload.materialGroup);
    payload.materialId = extractId(payload.materialId || payload.material);
    payload.geoName = typeof payload.geoName === 'string' ? payload.geoName.trim() : (payload.geoName || null);
    payload.serviceId = extractId(payload.serviceId);
    payload.subServiceId = extractId(payload.subServiceId);
    payload.demandedBy = extractId(payload.demandedBy || payload.demandedById);
    payload.assesmentOf = extractId(payload.assesmentOf || payload.assesmentOfId || payload.assessmentOf || payload.assessmentOfId);
    payload.domains = extractId(payload.domains || payload.domainId || payload.domain);
    payload.geoType = extractId(payload.geoType || payload.geoTypeId);
    payload.locationId = extractId(payload.locationId || payload.branchId);

    return payload;
};

const validateCreateAssessment = (payload = {}) => {
    if (!payload || typeof payload !== 'object') {
        throw AppError.badRequest('Request payload is required');
    }

    if (!payload.serviceId) {
        throw AppError.badRequest('serviceId (service master) is required');
    }

    if (!payload.demandedBy) {
        throw AppError.badRequest('demandedBy (shipper master) is required');
    }

    if (!payload.assesmentOf) {
        throw AppError.badRequest('assesmentOf (shipper master) is required');
    }

    if (!payload.domains) {
        throw AppError.badRequest('domains (quick code domain) is required');
    }

    if (payload.parameter !== undefined && payload.parameter !== null && !Array.isArray(payload.parameter)) {
        throw AppError.badRequest('parameter must be an array of main parameter items');
    }
};


const validateAssignAuditor = (payload = {}) => {
    if (!payload || typeof payload !== 'object') {
        throw AppError.badRequest('Request payload is required');
    }

    if (!payload.auditorIds || !Array.isArray(payload.auditorIds) || payload.auditorIds.length === 0) {
        throw AppError.badRequest('auditorIds must be a non-empty array of auditor user IDs');
    }

    const cleanedAuditorIds = [];
    for (let i = 0; i < payload.auditorIds.length; i++) {
        const id = extractId(payload.auditorIds[i]);
        if (!id) {
            throw AppError.badRequest(`auditorIds at index ${i} must be a valid ID string`);
        }
        cleanedAuditorIds.push(id);
    }
    payload.auditorIds = [...new Set(cleanedAuditorIds)];

    if (payload.remarks !== undefined && payload.remarks !== null) {
        if (typeof payload.remarks !== 'string') {
            throw AppError.badRequest('remarks must be a string');
        }
        payload.remarks = payload.remarks.trim();
    }
};

const validateAuditParameters = (payload = []) => {
    const list = Array.isArray(payload) ? payload : (payload?.parameters || []);

    if (!Array.isArray(list) || list.length === 0) {
        throw AppError.badRequest('Payload must be a non-empty array of audit parameter items');
    }

    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || typeof item !== 'object') {
            throw AppError.badRequest(`Parameter item at index ${i} must be an object`);
        }

        const id = extractId(item.id);
        if (!id) {
            throw AppError.badRequest(`Parameter item at index ${i} requires a valid id`);
        }
        item.id = id;

        if (item.rating !== undefined && item.rating !== null) {
            const num = Number(item.rating);
            if (Number.isNaN(num)) {
                throw AppError.badRequest(`rating at index ${i} must be a valid number or null`);
            }
            item.rating = num;
        }

        if (item.selfRating !== undefined && item.selfRating !== null) {
            const num = Number(item.selfRating);
            if (Number.isNaN(num)) {
                throw AppError.badRequest(`selfRating at index ${i} must be a valid number or null`);
            }
            item.selfRating = num;
        }

        if (item.selfRemarks !== undefined && item.selfRemarks !== null) {
            if (typeof item.selfRemarks !== 'string') {
                throw AppError.badRequest(`selfRemarks at index ${i} must be a string or null`);
            }
            item.selfRemarks = item.selfRemarks.trim();
        }

        if (item.actionPlan !== undefined && item.actionPlan !== null) {
            if (typeof item.actionPlan !== 'string') {
                throw AppError.badRequest(`actionPlan at index ${i} must be a string or null`);
            }
            item.actionPlan = item.actionPlan.trim();
        }

        if (item.answer !== undefined && item.answer !== null) {
            if (typeof item.answer !== 'string') {
                throw AppError.badRequest(`answer at index ${i} must be a string or null`);
            }
            item.answer = item.answer.trim();
        }

        if (item.document !== undefined && item.document !== null) {
            if (typeof item.document !== 'string') {
                throw AppError.badRequest(`document at index ${i} must be a string or null`);
            }
            item.document = item.document.trim();
        }

        if (item.remarks !== undefined && item.remarks !== null) {
            if (typeof item.remarks !== 'string') {
                throw AppError.badRequest(`remarks at index ${i} must be a string or null`);
            }
            item.remarks = item.remarks.trim();
        }
    }
};

const validateUpdateActionPlan = (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw AppError.badRequest('Request body must be a JSON object');
    }

    const assessmentId = extractId(payload.assessmentId);
    if (!assessmentId) {
        throw AppError.badRequest('assessmentId is required');
    }

    if (!Array.isArray(payload.parameters) || payload.parameters.length === 0) {
        throw AppError.badRequest('parameters array is required and must not be empty');
    }

    const normalizedParameters = payload.parameters.map((item, i) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw AppError.badRequest(`Parameter item at index ${i} must be an object`);
        }

        const id = extractId(item.id);
        if (!id) {
            throw AppError.badRequest(`Parameter id at index ${i} is required`);
        }

        if (item.actionPlan === undefined) {
            throw AppError.badRequest(`actionPlan at index ${i} is required`);
        }

        if (item.actionPlan !== null && typeof item.actionPlan !== 'string') {
            throw AppError.badRequest(`actionPlan at index ${i} must be a string or null`);
        }

        return {
            id,
            actionPlan: item.actionPlan === null ? null : item.actionPlan.trim(),
        };
    });

    return {
        assessmentId,
        parameters: normalizedParameters,
    };
};

module.exports = {
    parseAssessmentPayload,
    validateCreateAssessment,
    validateAssignAuditor,
    validateAuditParameters,
    validateUpdateActionPlan,
    extractId,
};
