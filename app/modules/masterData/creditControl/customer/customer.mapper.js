const crypto = require("crypto");

function generateApiKey(length = 12) {
    return crypto.randomBytes(length).toString("hex");
}

function mapGstDetail(gstDetail = []) {
    return {
        create: gstDetail.map((item) => ({
            address1: item.address1,
            address2: item.address2 || null,
            gstNo: item.gstNo,
            stateId: item.stateId,
            gstType: item.gstType || null,
            gstStatus: item.gstStatus || null,
            gstRegistrationDate: item.gstRegistrationDate || null,
            gstRate: item.gstRate || null,
        })),
    };
}

function mapContacts(contacts = []) {
    return {
        create: contacts.map((contact) => ({
            name: contact.name,
            role: contact.role,
            email: contact.email,
            phone: contact.phone,
        })),
    };
}

function mapCustomerAddress(addresses = []) {
    return {
        create: addresses.map((address) => ({
            addressTypeId: address.addressTypeId,
            address1: address.address1,
            address2: address.address2 || "",
            cityId: address.cityId,
            stateId: address.stateId,
            postalCodeId: address.postalCodeId,
            countryId: address.countryId,
        })),
    };
}

function mapGstDetailForUpdate(gstDetail = []) {
    return {
        deleteMany: {},
        ...mapGstDetail(gstDetail),
    };
}

function mapContactsForUpdate(contacts = []) {
    return {
        deleteMany: {},
        ...mapContacts(contacts),
    };
}

function mapCustomerAddressForUpdate(addresses = []) {
    return {
        deleteMany: {},
        ...mapCustomerAddress(addresses),
    };
}

module.exports = {
    generateApiKey,
    mapGstDetail,
    mapContacts,
    mapCustomerAddress,
    mapGstDetailForUpdate,
    mapContactsForUpdate,
    mapCustomerAddressForUpdate,
};
