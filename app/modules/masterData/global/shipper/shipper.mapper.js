function mapContactsForCreate(contacts = []) {
    if (!Array.isArray(contacts) || contacts.length === 0) return undefined;
    return {
        create: contacts.map((contact) => ({
            ...(contact.id ? { id: contact.id } : {}),
            roleId: contact.roleId || null,
            contactName: contact.contactName ? contact.contactName.trim() : '',
            countryCallingCode: contact.countryCallingCode || null,
            phone: contact.phone || null,
            email: contact.email ? contact.email.trim() : null,
        })),
    };
}

function mapContactsForUpdate(contacts = []) {
    if (!Array.isArray(contacts)) return undefined;
    return {
        deleteMany: {},
        create: contacts.map((contact) => ({
            ...(contact.id ? { id: contact.id } : {}),
            roleId: contact.roleId || null,
            contactName: contact.contactName ? contact.contactName.trim() : '',
            countryCallingCode: contact.countryCallingCode || null,
            phone: contact.phone || null,
            email: contact.email ? contact.email.trim() : null,
        })),
    };
}

function mapServicesForCreate(services = []) {
    if (!Array.isArray(services) || services.length === 0) return undefined;
    return {
        create: services
            .filter((item) => item?.serviceId)
            .map((item) => {
                const rawSub = item.subServiceId !== undefined
                    ? item.subServiceId
                    : (item.subServices !== undefined ? item.subServices : item.subServiceIds);
                let subServiceIds = [];
                if (Array.isArray(rawSub)) {
                    subServiceIds = rawSub.map((sub) =>
                        typeof sub === 'string' ? sub : (sub?.subServiceId || sub?.id)
                    );
                } else if (typeof rawSub === 'string' && rawSub.trim()) {
                    subServiceIds = [rawSub.trim()];
                }
                subServiceIds = [...new Set(subServiceIds.filter(Boolean))];

                const servicePayload = {
                    serviceId: item.serviceId,
                    ...(item.id ? { id: item.id } : {}),
                };
                if (subServiceIds.length > 0) {
                    servicePayload.subServices = {
                        create: subServiceIds.map((subId) => ({
                            subServiceId: subId,
                        })),
                    };
                }
                return servicePayload;
            }),
    };
}

function mapServicesForUpdate(services = []) {
    if (!Array.isArray(services)) return undefined;
    return mapServicesForCreate(services);
}

function normalizeShipperPayload(body) {
    if (!body || typeof body !== 'object') return;

    if ('isActive' in body && body.isActive !== null && body.isActive !== undefined) {
        if (typeof body.isActive === 'string') {
            const lower = body.isActive.trim().toLowerCase();
            body.isActive = lower === 'true' || lower === 'yes' || lower === '1';
        } else if (typeof body.isActive === 'number') {
            body.isActive = body.isActive === 1;
        }
    }

    if (body.expiryDate) {
        const d = new Date(body.expiryDate);
        if (!isNaN(d.getTime())) {
            body.expiryDate = d.toISOString();
        }
    }
}

module.exports = {
    mapContactsForCreate,
    mapContactsForUpdate,
    mapServicesForCreate,
    mapServicesForUpdate,
    normalizeShipperPayload,
};

