const AppError = require('../../../../shared/errors/AppError');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateAddShipperPayload(body) {
    if (!body || typeof body !== 'object') {
        throw AppError.badRequest('Request body is required and must be an object');
    }

    if (!body.companyName || typeof body.companyName !== 'string' || !body.companyName.trim()) {
        throw AppError.badRequest('companyName is required and must be a non-empty string');
    }

    if (body.cin !== undefined && body.cin !== null && typeof body.cin !== 'string') {
        throw AppError.badRequest('cin must be a string');
    }

    if (body.expiryDate !== undefined && body.expiryDate !== null && body.expiryDate !== '') {
        const d = new Date(body.expiryDate);
        if (isNaN(d.getTime())) {
            throw AppError.badRequest('expiryDate must be a valid date');
        }
    }

    if (body.services !== undefined && body.services !== null) {
        if (!Array.isArray(body.services)) {
            throw AppError.badRequest('services must be an array');
        }

        body.services.forEach((serviceItem, index) => {
            if (!serviceItem || typeof serviceItem !== 'object') {
                throw AppError.badRequest(`Service at index ${index} must be an object`);
            }

            if (!serviceItem.serviceId || typeof serviceItem.serviceId !== 'string' || !serviceItem.serviceId.trim()) {
                throw AppError.badRequest(`serviceId is required and must be a non-empty string for service at index ${index}`);
            }

            const rawSub = serviceItem.subServiceId !== undefined
                ? serviceItem.subServiceId
                : (serviceItem.subServices !== undefined ? serviceItem.subServices : serviceItem.subServiceIds);
            if (rawSub !== undefined && rawSub !== null) {
                if (Array.isArray(rawSub)) {
                    rawSub.forEach((sub, subIndex) => {
                        const subId = typeof sub === 'string' ? sub : (sub?.subServiceId || sub?.id);
                        if (!subId || typeof subId !== 'string' || !subId.trim()) {
                            throw AppError.badRequest(`subServiceId at index ${subIndex} for service at index ${index} must be a non-empty string`);
                        }
                    });
                } else if (typeof rawSub !== 'string' || !rawSub.trim()) {
                    throw AppError.badRequest(`subServiceId must be an array for service at index ${index}`);
                }
            }
        });
    }

    if (body.contacts !== undefined && body.contacts !== null) {
        if (!Array.isArray(body.contacts)) {
            throw AppError.badRequest('contacts must be an array');
        }

        body.contacts.forEach((contact, index) => {
            if (!contact || typeof contact !== 'object') {
                throw AppError.badRequest(`Contact at index ${index} must be an object`);
            }

            if (!contact.contactName || typeof contact.contactName !== 'string' || !contact.contactName.trim()) {
                throw AppError.badRequest(`contactName is required for contact at index ${index}`);
            }

            if (contact.email !== undefined && contact.email !== null && contact.email !== '') {
                if (typeof contact.email !== 'string' || !EMAIL_REGEX.test(contact.email.trim())) {
                    throw AppError.badRequest(`Invalid email format for contact at index ${index}: ${contact.email}`);
                }
            }
        });
    }
}

function validateUpdateShipperPayload(body) {
    if (!body || typeof body !== 'object') {
        throw AppError.badRequest('Request body is required and must be an object');
    }

    if (body.companyName !== undefined) {
        if (typeof body.companyName !== 'string' || !body.companyName.trim()) {
            throw AppError.badRequest('companyName must be a non-empty string');
        }
    }

    if (body.cin !== undefined && body.cin !== null && typeof body.cin !== 'string') {
        throw AppError.badRequest('cin must be a string');
    }

    if (body.expiryDate !== undefined && body.expiryDate !== null && body.expiryDate !== '') {
        const d = new Date(body.expiryDate);
        if (isNaN(d.getTime())) {
            throw AppError.badRequest('expiryDate must be a valid date');
        }
    }

    if (body.services !== undefined && body.services !== null) {
        if (!Array.isArray(body.services)) {
            throw AppError.badRequest('services must be an array');
        }

        body.services.forEach((serviceItem, index) => {
            if (!serviceItem || typeof serviceItem !== 'object') {
                throw AppError.badRequest(`Service at index ${index} must be an object`);
            }

            if (!serviceItem.serviceId || typeof serviceItem.serviceId !== 'string' || !serviceItem.serviceId.trim()) {
                throw AppError.badRequest(`serviceId is required and must be a non-empty string for service at index ${index}`);
            }

            const rawSub = serviceItem.subServiceId !== undefined
                ? serviceItem.subServiceId
                : (serviceItem.subServices !== undefined ? serviceItem.subServices : serviceItem.subServiceIds);
            if (rawSub !== undefined && rawSub !== null) {
                if (Array.isArray(rawSub)) {
                    rawSub.forEach((sub, subIndex) => {
                        const subId = typeof sub === 'string' ? sub : (sub?.subServiceId || sub?.id);
                        if (!subId || typeof subId !== 'string' || !subId.trim()) {
                            throw AppError.badRequest(`subServiceId at index ${subIndex} for service at index ${index} must be a non-empty string`);
                        }
                    });
                } else if (typeof rawSub !== 'string' || !rawSub.trim()) {
                    throw AppError.badRequest(`subServiceId must be an array for service at index ${index}`);
                }
            }
        });
    }

    if (body.contacts !== undefined && body.contacts !== null) {
        if (!Array.isArray(body.contacts)) {
            throw AppError.badRequest('contacts must be an array');
        }

        body.contacts.forEach((contact, index) => {
            if (!contact || typeof contact !== 'object') {
                throw AppError.badRequest(`Contact at index ${index} must be an object`);
            }

            if (!contact.contactName || typeof contact.contactName !== 'string' || !contact.contactName.trim()) {
                throw AppError.badRequest(`contactName is required for contact at index ${index}`);
            }

            if (contact.email !== undefined && contact.email !== null && contact.email !== '') {
                if (typeof contact.email !== 'string' || !EMAIL_REGEX.test(contact.email.trim())) {
                    throw AppError.badRequest(`Invalid email format for contact at index ${index}: ${contact.email}`);
                }
            }
        });
    }
}

async function validateMasterReferences(body, prismaClient) {
    if (!body || typeof body !== 'object') return;

    if (body.shipperTypeId) {
        const found = await prismaClient.MST_GBL_GeneralCode.findFirst({
            where: { id: body.shipperTypeId, deleted: false },
            select: { id: true },
        });
        if (!found) {
            throw AppError.badRequest(`Invalid shipperTypeId: ${body.shipperTypeId}. Record not found in quick code master.`);
        }
    }

    if (body.domainId) {
        const found = await prismaClient.MST_GBL_GeneralCode.findFirst({
            where: { id: body.domainId, deleted: false },
            select: { id: true },
        });
        if (!found) {
            throw AppError.badRequest(`Invalid domainId: ${body.domainId}. Record not found in quick code master.`);
        }
    }

    if (Array.isArray(body.services)) {
        for (let i = 0; i < body.services.length; i++) {
            const s = body.services[i];
            if (s?.serviceId) {
                const foundService = await prismaClient.MST_OPS_Service.findFirst({
                    where: { id: s.serviceId, deleted: false },
                    select: { id: true },
                });
                if (!foundService) {
                    throw AppError.badRequest(`Invalid serviceId: ${s.serviceId} at index ${i}. Record not found in service master.`);
                }
            }

            const rawSub = s?.subServiceId !== undefined
                ? s.subServiceId
                : (s?.subServices !== undefined ? s.subServices : s?.subServiceIds);
            const subIds = Array.isArray(rawSub)
                ? rawSub.map((sub) => (typeof sub === 'string' ? sub : (sub?.subServiceId || sub?.id))).filter(Boolean)
                : (typeof rawSub === 'string' && rawSub.trim() ? [rawSub.trim()] : []);

            for (let j = 0; j < subIds.length; j++) {
                const subId = subIds[j];
                const foundSub = await prismaClient.MST_OPS_Sub_Service.findFirst({
                    where: { id: subId, deleted: false },
                    select: { id: true, serviceMasterId: true },
                });
                if (!foundSub) {
                    throw AppError.badRequest(`Invalid subServiceId: ${subId} at index ${j} for service at index ${i}. Record not found in sub service master.`);
                }
                if (foundSub.serviceMasterId && s.serviceId && foundSub.serviceMasterId !== s.serviceId) {
                    throw AppError.badRequest(`subServiceId: ${subId} does not belong to serviceId: ${s.serviceId}`);
                }
            }
        }
    }

    if (body.countryId) {
        const found = await prismaClient.MST_ADM_GEO_Country.findFirst({
            where: { id: body.countryId, deleted: false },
            select: { id: true },
        });
        if (!found) {
            throw AppError.badRequest(`Invalid countryId: ${body.countryId}. Record not found in country master.`);
        }
    }

    if (body.stateId) {
        const found = await prismaClient.MST_ADM_GEO_State.findFirst({
            where: { id: body.stateId, deleted: false },
            select: { id: true },
        });
        if (!found) {
            throw AppError.badRequest(`Invalid stateId: ${body.stateId}. Record not found in state master.`);
        }
    }

    if (body.cityId) {
        const found = await prismaClient.MST_ADM_GEO_City.findFirst({
            where: { id: body.cityId, deleted: false },
            select: { id: true },
        });
        if (!found) {
            throw AppError.badRequest(`Invalid cityId: ${body.cityId}. Record not found in city master.`);
        }
    }

    if (body.postalCodeId) {
        const foundArea = await prismaClient.MST_OPS_GEO_PostalCode_Area.findFirst({
            where: { id: body.postalCodeId },
            select: { id: true },
        });
        if (!foundArea) {
            const foundPostal = await prismaClient.MST_OPS_GEO_PostalCode.findFirst({
                where: { id: body.postalCodeId, deleted: false },
                select: { id: true },
            });
            if (!foundPostal) {
                throw AppError.badRequest(`Invalid postalCodeId: ${body.postalCodeId}. Record not found in postal code master.`);
            }
        }
    }

    if (Array.isArray(body.contacts)) {
        for (let i = 0; i < body.contacts.length; i++) {
            const contact = body.contacts[i];
            if (contact?.roleId) {
                const foundRole = await prismaClient.MST_GBL_GeneralCode.findFirst({
                    where: { id: contact.roleId, deleted: false },
                    select: { id: true },
                });
                if (!foundRole) {
                    throw AppError.badRequest(`Invalid roleId: ${contact.roleId} for contact at index ${i}. Record not found in quick code master.`);
                }
            }
        }
    }
}

module.exports = {
    validateAddShipperPayload,
    validateUpdateShipperPayload,
    validateMasterReferences,
};
