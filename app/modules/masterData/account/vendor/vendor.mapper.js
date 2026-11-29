const crypto = require("crypto");

function generateApiKey(length = 12) {
    return crypto.randomBytes(length).toString("hex");
}

function mapVendorBranches(branches = []) {
    return {
        create: branches.map((branch) => ({
            branchName: branch.branchName,
            address: branch.address,
            gstNo: branch.gstNo,
            gstVerified: branch.gstVerified,
            email: branch.email,
            contactPerson: branch.contactPerson,
            mobile: branch.mobile,
            countryId: branch.countryId,
            stateId: branch.stateId,
        })),
    };
}

function mapBankDetails(bankDetails = []) {
    return {
        create: bankDetails.map((bank) => ({
            bankNameId: bank.bankNameId,
            accountNumber: bank.accountNumber,
            ifscCode: bank.ifscCode,
            branchName: bank.branchName,
        })),
    };
}

function mapVendorTypes(vendorTypes = []) {
    return {
        create: vendorTypes.map((type) => ({ typeId: type })),
    };
}

function mapAssociatedBranches(branchIds = []) {
    return {
        create: branchIds.map((branchId) => ({ branchId })),
    };
}

function mapVendorBranchesForUpdate(branches = []) {
    return {
        deleteMany: {},
        ...mapVendorBranches(branches),
    };
}

function mapBankDetailsForUpdate(bankDetails = []) {
    return {
        deleteMany: {},
        ...mapBankDetails(bankDetails),
    };
}

function mapVendorTypesForUpdate(vendorTypes = []) {
    return {
        deleteMany: {},
        ...mapVendorTypes(vendorTypes),
    };
}

function mapAssociatedBranchesForUpdate(branchIds = []) {
    return {
        deleteMany: {},
        ...mapAssociatedBranches(branchIds),
    };
}

module.exports = {
    generateApiKey,
    mapVendorBranches,
    mapBankDetails,
    mapVendorTypes,
    mapAssociatedBranches,
    mapVendorBranchesForUpdate,
    mapBankDetailsForUpdate,
    mapVendorTypesForUpdate,
    mapAssociatedBranchesForUpdate,
};
