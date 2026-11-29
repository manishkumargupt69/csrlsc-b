const clientService = {}
const bcrypt = require("bcrypt");
const prisma = require('../../../../shared/prisma/prisma');
const commonUtil = require('../../../../shared/helpers/commonUtil');
const commonErrorHandler = require('../../../../shared/errors/commonErrorHandler');
const AppError = require('../../../../shared/errors/AppError');
const masterDataCopyUtil = require('../../../../shared/helpers/masterDataCopyUtil'); // Import the utility
const roleComponentService = require('../../admin/roleComponent/roleComponent.service');

const validateComponents = (components, { required = false } = {}) => {
    if (components === undefined || components === null) {
        if (required) throw AppError.badRequest('components is required');
        return [];
    }

    if (!Array.isArray(components)) {
        throw AppError.badRequest('components must be an array');
    }

    return components.map((component, index) => {
        if (!component?.componentId) {
            throw AppError.badRequest(`componentId is required at components[${index}]`);
        }

        if (!Array.isArray(component.actions) || component.actions.length === 0) {
            throw AppError.badRequest(`actions is required at components[${index}]`);
        }

        return {
            componentId: component.componentId,
            actions: [...new Set(component.actions)],
        };
    });
};

const resolveComponentsPayload = (body, { required = false } = {}) => {
    const componentPayload = body?.components ?? body?.roleComponents ?? body?.roleComponent;
    return validateComponents(componentPayload, { required });
};

const validateShipperType = async (shipperTypeId) => {
    if (!shipperTypeId) return;
    const found = await prisma.MST_GBL_GeneralCode.findFirst({
        where: { id: shipperTypeId, deleted: false },
        select: { id: true }
    });
    if (!found) {
        throw AppError.badRequest(`Invalid shipperTypeId: ${shipperTypeId}. Record not found in quick code master.`);
    }
};

const getClientAdminRole = async (tx, clientId) => {
    // 0. Check roleId directly on MST_GBL_Client
    const clientRows = await tx.$queryRawUnsafe(
        `SELECT "roleId" FROM "MST_GBL_Client" WHERE "clientId" = $1 LIMIT 1`,
        clientId
    );
    if (clientRows[0]?.roleId) {
        const role = await tx.MST_GBL_Role.findFirst({
            where: { id: clientRows[0].roleId, deleted: false },
            select: { id: true, roleName: true }
        });
        if (role) return role;
    }

    // 1. Check if admin user has defaultRoleId
    const adminUser = await tx.MST_ADM_User.findFirst({
        where: {
            clientId,
            OR: [
                { isAdmin: true },
                { userId: String(clientId) },
                { role: 'ADMIN' }
            ],
            deleted: false
        },
        select: { defaultRoleId: true },
        orderBy: { createdAt: 'asc' }
    });

    if (adminUser?.defaultRoleId) {
        const role = await tx.MST_GBL_Role.findFirst({
            where: { id: adminUser.defaultRoleId, deleted: false },
            select: { id: true, roleName: true }
        });
        if (role) return role;
    }

    let clientAdminRole = await tx.MST_GBL_Role.findFirst({
        where: {
            roleName: 'Client Admin',
            clientId,
            deleted: false
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true, roleName: true },
    });

    if (!clientAdminRole) {
        clientAdminRole = await tx.MST_GBL_Role.findFirst({
            where: {
                roleName: 'Client Admin',
                clientId: 1000,
                deleted: false
            },
            select: { id: true, roleName: true },
        });
    }

    if (!clientAdminRole) throw AppError.notFound('Role not found for client');
    return clientAdminRole;
};

const copyRolesAndMenusForNewClient = async (tx, { newClientId, companyId, selectedRole, components, actor }) => {
    const templateRoles = await tx.MST_GBL_Role.findMany({
        where: {
            clientId: 1000,
            deleted: false,
            roleName: { notIn: ['Super Admin', 'SUPERADMIN'] },
        },
        orderBy: { createdAt: 'asc' },
    });

    const targetCompanyId = companyId || null;

    const existingRoles = await tx.MST_GBL_Role.findMany({
        where: { clientId: newClientId, companyId: targetCompanyId, deleted: false },
        select: { id: true, roleName: true },
    });
    const existingRoleMap = new Map(existingRoles.map(r => [r.roleName.trim().toLowerCase(), r]));

    const templateRoleIds = templateRoles.map(r => r.id);
    const allTemplateMenus = await tx.MST_GBL_Role_Menu.findMany({
        where: { roleId: { in: templateRoleIds } },
    });

    const menusByRoleId = new Map();
    for (const menu of allTemplateMenus) {
        if (!menusByRoleId.has(menu.roleId)) menusByRoleId.set(menu.roleId, []);
        menusByRoleId.get(menu.roleId).push(menu);
    }

    let assignedRoleId = selectedRole.id;
    let assignedRoleName = selectedRole.roleName;

    for (const sourceRole of templateRoles) {
        const roleKey = sourceRole.roleName.trim().toLowerCase();
        let targetRole = existingRoleMap.get(roleKey);

        if (!targetRole) {
            targetRole = await tx.MST_GBL_Role.create({
                data: {
                    code: sourceRole.code,
                    roleName: sourceRole.roleName,
                    nameCode: sourceRole.nameCode || `${sourceRole.roleName} (${sourceRole.code || ''})`,
                    admin: sourceRole.admin,
                    clientId: newClientId,
                    companyId: targetCompanyId,
                    createdByRole: actor.createdByRole || 'Super Admin',
                    createdById: actor.createdById,
                    createdBy: actor.createdBy || 'Super Admin',
                },
                select: { id: true, roleName: true },
            });
            existingRoleMap.set(roleKey, targetRole);
        }

        const isSelectedRole = sourceRole.id === selectedRole.id || roleKey === selectedRole.roleName.trim().toLowerCase();
        if (isSelectedRole) {
            assignedRoleId = targetRole.id;
            assignedRoleName = targetRole.roleName;
        }

        if (isSelectedRole && Array.isArray(components) && components.length > 0) {
            await roleComponentService.saveRoleComponent(tx, {
                roleId: targetRole.id,
                components,
            }, {
                clientId: newClientId,
                role: 'Super Admin',
                id: actor.createdById,
                name: actor.createdBy || 'Super Admin',
                grantingRoleId: null,
            });
        } else {
            const sourceRoleMenus = menusByRoleId.get(sourceRole.id) || [];
            if (sourceRoleMenus.length > 0) {
                const menusToInsert = sourceRoleMenus.map(menu => ({
                    roleId: targetRole.id,
                    componentId: menu.componentId,
                    action: menu.action,
                    hasAccess: menu.hasAccess,
                    grantedByRoleId: targetRole.id,
                    clientId: newClientId,
                    createdByRole: actor.createdByRole || 'Super Admin',
                    createdById: actor.createdById,
                    createdBy: actor.createdBy || 'Super Admin',
                }));

                await tx.MST_GBL_Role_Menu.createMany({
                    data: menusToInsert,
                    skipDuplicates: true,
                });
            }
        }
    }

    if (assignedRoleId === selectedRole.id && Array.isArray(components) && components.length > 0) {
        await roleComponentService.saveRoleComponent(tx, {
            roleId: selectedRole.id,
            components,
        }, {
            clientId: newClientId,
            role: 'Super Admin',
            id: actor.createdById,
            name: actor.createdBy || 'Super Admin',
            grantingRoleId: null,
        });
    }

    return { assignedRoleId, assignedRoleName };
};

// Optimized version of clientService.addClient
clientService.addClient = async (body) => {
    try {
        if (body.shipperId) {
            const shipper = await prisma.MST_GBL_Shipper.findFirst({
                where: { id: body.shipperId, deleted: false },
                select: { id: true, companyName: true }
            });
            if (!shipper) {
                throw AppError.badRequest(`Invalid shipperId: ${body.shipperId}. Shipper not found.`);
            }
            body.name = shipper.companyName;
        }

        if (body.shipperTypeId) {
            await validateShipperType(body.shipperTypeId);
        }

        // Validate roleId (required, no hardcoded Client Admin fallback)
        const requestedRoleId = body.roleId || body.clientAdminRoleId || body.defaultRoleId;
        if (!requestedRoleId) {
            throw AppError.badRequest('roleId is required');
        }

        const selectedRole = await prisma.MST_GBL_Role.findFirst({
            where: { id: requestedRoleId, deleted: false },
            select: { id: true, roleName: true }
        });
        if (!selectedRole) {
            throw AppError.notFound(`Role not found: ${requestedRoleId}`);
        }

        const components = resolveComponentsPayload(body, { required: true });
        const employeeFullName = body.name;
        const employeeFirstName = employeeFullName;
        const employeeLastName = body.lastName || 'Admin';

        // 1. Validate acting user permissions first (fail fast)
        const actingUser = await prisma.MST_ADM_User.findUnique({
            where: { id: body.createdById },
            select: { id: true, role: true, name: true, clientId: true, isSuperAdmin: true }
        });

        if (!actingUser) {
            throw AppError.notFound("Acting user not found");
        }

        const isAllowedUser = actingUser.role === "SUPERADMIN" || 
            actingUser.role === "Super Admin" || 
            actingUser.isSuperAdmin === true ||
            actingUser.clientId === 1000 ||
            actingUser.clientId === 1001;
        if (!isAllowedUser) {
            throw AppError.forbidden("You don't have permission to perform this action.");
        }

        // 2. Parallel existence checks with optimized queries
        const [existingCompany, existingUser, existingClient, latestClient] = await Promise.all([
            prisma.MST_ADM_Company.findFirst({
                where: { name: body.name },
                select: { id: true }
            }),
            prisma.MST_ADM_User.findFirst({
                where: { userId: body.email },
                select: { id: true }
            }),
            prisma.MST_GBL_Client.findFirst({
                where: { email: body.email },
                select: { id: true }
            }),
            prisma.MST_GBL_Client.findFirst({
                orderBy: { clientId: "desc" },
                select: { clientId: true },
                take: 1,
            })
        ]);

        // 3. Validate uniqueness (fail fast before generating codes)
        if (existingCompany) throw AppError.badRequest("Company already exists");
        if (existingUser) throw AppError.badRequest("User already exists");
        if (existingClient) throw AppError.badRequest("Client already exists");

        // 4. Calculate new client ID
        const newClientId = latestClient ? latestClient.clientId + 1 : 1001;

        // 5. Generate all codes in parallel
        const [clientCode, userCode, companyCode, hashedPassword] = await Promise.all([
            commonUtil.autoGenerateCode("MST_GBL_Client", "C", "clientCode"),
            commonUtil.autoGenerateCode("MST_ADM_User", "U", "code", newClientId),
            commonUtil.autoGenerateCode("MST_ADM_Company", "CMP", "code", newClientId),
            bcrypt.hash("admin@123", 10)
        ]);

        // 6. Prepare data objects (shared timestamp for consistency)
        const timestamp = new Date();
        const commonCreatorData = {
            createdBy: "Super Admin",
            createdByRole: "Super Admin",
            createdById: body.createdById,
            createdAt: timestamp
        };

        const client = {
            clientCode,
            clientId: newClientId,
            shipperId: body.shipperId || null,
            shipperTypeId: body.shipperTypeId || null,
            name: body.name,
            mobile: body.mobile,
            email: body.email,
            displayName: body.displayName || body.name || "",
            address1: body.address1 || "",
            address2: body.address2 || "",
            gstNo: body.gstNo || "",
            employeeCount: body.employeeCount || 0,
            panNo: body.panNo || "",
            tanNo: body.tanNo || "",
            cityId: body.cityId || null,
            stateId: body.stateId || null,
            countryId : body.countryId || null,
            ...commonCreatorData
        };

        const user = {
            name: body.name,
            clientName: body.displayName,
            code: userCode,
            nameCode: `${body.name} (${userCode})`,
            userId: String(newClientId),
            userType: "EMPLOYEE",
            mobile: body.mobile,
            email: body.email,
            pwdHash: hashedPassword,
            isAdmin: true,
            role: "ADMIN",
            defaultRoleId: selectedRole.id,
            defaultRoleName: selectedRole.roleName,
            cityId: body.cityId || null,
            stateId: body.stateId || null,
            countryId: body.countryId || null,
            postalCodeId: body.postalCodeId || null,
            ...commonCreatorData
        };

        const company = {
            name: body.name,
            code: companyCode,
            nameCode: `${body.name} (${companyCode})`,
            phone: body.mobile,
            email: body.email,
            address1: body.address1 || null,
            address2: body.address2 || null,
            cityId: body.cityId || null,
            stateId: body.stateId || null,
            countryId: body.countryId || null,
            postalCodeId: body.postalCodeId || null,
            panNo: body.panNo || null,
            tanNo: body.tanNo || null,
            ...commonCreatorData
        };

        // 7. Execute transaction with optimized queries
        await prisma.$transaction(async (tx) => {
            // Create Client
            const createdClient = await tx.MST_GBL_Client.create({
                data: client,
                select: { id: true, clientId: true }
            });

            // Create Company (default company for client)
            const createdCompany = await tx.MST_ADM_Company.create({
                data: {
                    ...company,
                    clientId: createdClient.clientId
                },
                select: { id: true }
            });

            // Auto-copy all template roles and menu permissions from client 1000 to new client with default company
            const { assignedRoleId, assignedRoleName } = await copyRolesAndMenusForNewClient(tx, {
                newClientId: createdClient.clientId,
                companyId: createdCompany.id,
                selectedRole,
                components,
                actor: {
                    createdById: body.createdById,
                    createdByRole: commonCreatorData.createdByRole,
                    createdBy: commonCreatorData.createdBy,
                },
            });

            // Set roleId on MST_GBL_Client table
            await tx.$executeRawUnsafe(
                `UPDATE "MST_GBL_Client" SET "roleId" = $1 WHERE "id" = $2`,
                assignedRoleId,
                createdClient.id
            );

            const employeeCode = await commonUtil.autoGenerateCode(
                "MST_ADM_Employee",
                "EMP",
                "employeeCode",
                createdClient.clientId,
                createdCompany.id,
                tx
            );

            const createdEmployee = await tx.MST_ADM_Employee.create({
                data: {
                    firstName: employeeFirstName,
                    lastName: employeeLastName,
                    middleName: body.middleName || null,
                    autoCodeGenerated: true,
                    fullName: employeeFullName,
                    employeeCode,
                    nameCode: `${employeeFullName} (${employeeCode})`,
                    email: body.email,
                    phoneNumber: body.mobile,
                    countryId: body.countryId || null,
                    roleId: assignedRoleId,
                    companyId: createdCompany.id,
                    clientId: createdClient.clientId,
                    ...commonCreatorData
                },
                select: { id: true }
            });

            // Create User
            const createdUser = await tx.MST_ADM_User.create({
                data: {
                    ...user,
                    defaultRoleId: assignedRoleId,
                    defaultRoleName: assignedRoleName,
                    employeeId: createdEmployee.id,
                    clientId: createdClient.clientId,
                    companyId: createdCompany.id
                },
                select: { id: true }
            });

            // Create User-Company relationship
            const createdUserCompany = await tx.MST_ADM_User_Company.create({
                data: {
                    userId: createdUser.id,
                    companyId: createdCompany.id,
                    defaultRoleId: assignedRoleId,
                    defaultRoleName: assignedRoleName,
                },
                select: { id: true }
            });

            await tx.MST_ADM_User_Role.create({
                data: {
                    userCompanyId: createdUserCompany.id,
                    roleId: assignedRoleId
                }
            });
        }, {
            timeout: 60000,
            maxWait: 10000,
        });

        return "Client added successfully with roles and permissions";
    } catch (error) {
        throw commonErrorHandler(error, 'ClientService', 'addClient');
    }
};

clientService.updateClient = async (clientId, body, actingUser) => {
    try {
        const hasComponentPayload = Object.prototype.hasOwnProperty.call(body || {}, 'components')
            || Object.prototype.hasOwnProperty.call(body || {}, 'roleComponents')
            || Object.prototype.hasOwnProperty.call(body || {}, 'roleComponent');

        if (!actingUser) {
            throw AppError.notFound('Acting user not found');
        }

        const existingClient = await prisma.MST_GBL_Client.findUnique({
            where: { id: clientId },
            select: { id: true, clientId: true, name: true, email: true, mobile: true }
        });

        if (!existingClient) throw AppError.notFound('Client not found');
        const isSuperAdmin = actingUser.role === 'SUPERADMIN' || actingUser.role === 'Super Admin' || actingUser.isSuperAdmin === true || actingUser.clientId === 1000 || actingUser.clientId === 1001;

        if (!isSuperAdmin && actingUser.clientId !== existingClient.clientId) {
            throw AppError.forbidden("You don't have permission to perform this action.");
        }

        const components = (isSuperAdmin && hasComponentPayload)
            ? resolveComponentsPayload(body)
            : undefined;

        if (body.shipperId) {
            const shipper = await prisma.MST_GBL_Shipper.findFirst({
                where: { id: body.shipperId, deleted: false },
                select: { id: true, companyName: true }
            });
            if (!shipper) {
                throw AppError.badRequest(`Invalid shipperId: ${body.shipperId}. Shipper not found.`);
            }
            body.name = shipper.companyName;
        }

        if (body.shipperTypeId) {
            await validateShipperType(body.shipperTypeId);
        }

        if (body.name !== undefined) {
            if (!body.name || !String(body.name).trim()) {
                throw AppError.badRequest('Client name cannot be empty');
            }
            if (body.name !== existingClient.name) {
                const duplicateName = await prisma.MST_GBL_Client.findFirst({
                    where: { name: body.name, NOT: { id: clientId } },
                    select: { id: true }
                });
                if (duplicateName) throw AppError.badRequest('Client name already exists');
            }
        }

        if (body.email !== undefined) {
            if (!body.email || !String(body.email).trim()) {
                throw AppError.badRequest('Client email cannot be empty');
            }
            if (!String(body.email).match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) {
                throw AppError.badRequest('Invalid email format');
            }
            if (body.email !== existingClient.email) {
                const duplicateEmail = await prisma.MST_GBL_Client.findFirst({
                    where: { email: body.email, NOT: { id: clientId } },
                    select: { id: true }
                });
                if (duplicateEmail) throw AppError.badRequest('Client email already exists');
            }
        }

        if (body.mobile !== undefined) {
            if (!body.mobile || !String(body.mobile).trim()) {
                throw AppError.badRequest('Client mobile cannot be empty');
            }
            const cleanMobile = String(body.mobile).trim();
            if (!cleanMobile.match(/^\d{10}$/)) {
                throw AppError.badRequest('Invalid mobile number format');
            }
            if (cleanMobile.startsWith('0')) {
                throw AppError.badRequest('Mobile number cannot start with 0');
            }
            if (cleanMobile !== existingClient.mobile) {
                const duplicateMobile = await prisma.MST_GBL_Client.findFirst({
                    where: { mobile: cleanMobile, NOT: { id: clientId } },
                    select: { id: true }
                });
                if (duplicateMobile) throw AppError.badRequest('Client mobile already exists');
            }
        }

        const timestamp = new Date();

        const clientUpdateData = {
            updateBy: body.updatedById || actingUser.id,
            updateAt: timestamp,
        };

        if (body.name !== undefined) clientUpdateData.name = body.name;
        if (body.shipperId !== undefined) clientUpdateData.shipperId = body.shipperId || null;
        if (body.shipperTypeId !== undefined) clientUpdateData.shipperTypeId = body.shipperTypeId || null;
        if (body.displayName !== undefined) clientUpdateData.displayName = body.displayName;
        if (body.mobile !== undefined) clientUpdateData.mobile = String(body.mobile).trim();
        if (body.email !== undefined) clientUpdateData.email = body.email;
        if (body.address1 !== undefined) clientUpdateData.address1 = body.address1;
        if (body.address2 !== undefined) clientUpdateData.address2 = body.address2;
        if (body.gstNo !== undefined) clientUpdateData.gstNo = body.gstNo;
        if (body.panNo !== undefined) clientUpdateData.panNo = body.panNo;
        if (body.tanNo !== undefined) clientUpdateData.tanNo = body.tanNo;
        if (body.employeeCount !== undefined) clientUpdateData.employeeCount = Number(body.employeeCount) || 0;
        if (body.cityId !== undefined) clientUpdateData.cityId = body.cityId || null;
        if (body.stateId !== undefined) clientUpdateData.stateId = body.stateId || null;
        if (body.countryId !== undefined) clientUpdateData.countryId = body.countryId || null;
        if (body.active !== undefined) clientUpdateData.active = Boolean(body.active);

        await prisma.$transaction(async (tx) => {
            await tx.MST_GBL_Client.update({
                where: { id: clientId },
                data: clientUpdateData
            });

            const newRoleId = body.roleId || body.clientAdminRoleId || body.defaultRoleId;
            let updatedRole = null;

            if (newRoleId) {
                updatedRole = await tx.MST_GBL_Role.findFirst({
                    where: { id: newRoleId, deleted: false },
                    select: { id: true, roleName: true }
                });
                if (!updatedRole) {
                    throw AppError.notFound(`Role not found: ${newRoleId}`);
                }

                // Update roleId on MST_GBL_Client table
                await tx.$executeRawUnsafe(
                    `UPDATE "MST_GBL_Client" SET "roleId" = $1 WHERE "id" = $2`,
                    updatedRole.id,
                    clientId
                );

                // Update defaultRoleId on the client's admin user(s)
                const adminUsers = await tx.MST_ADM_User.findMany({
                    where: {
                        clientId: existingClient.clientId,
                        OR: [
                            { isAdmin: true },
                            { userId: String(existingClient.clientId) },
                            { role: "ADMIN" }
                        ],
                        deleted: false
                    },
                    select: { id: true, employeeId: true }
                });

                for (const user of adminUsers) {
                    await tx.MST_ADM_User.update({
                        where: { id: user.id },
                        data: {
                            defaultRoleId: updatedRole.id,
                            defaultRoleName: updatedRole.roleName,
                            updateBy: body.updatedById,
                            updateAt: timestamp,
                        }
                    });

                    const userCompanies = await tx.MST_ADM_User_Company.findMany({
                        where: { userId: user.id },
                        select: { id: true }
                    });

                    for (const uc of userCompanies) {
                        await tx.MST_ADM_User_Company.update({
                            where: { id: uc.id },
                            data: {
                                defaultRoleId: updatedRole.id,
                                defaultRoleName: updatedRole.roleName,
                            }
                        });

                        const existingUserRole = await tx.MST_ADM_User_Role.findFirst({
                            where: {
                                userCompanyId: uc.id,
                                roleId: updatedRole.id
                            }
                        });

                        if (!existingUserRole) {
                            await tx.MST_ADM_User_Role.create({
                                data: {
                                    userCompanyId: uc.id,
                                    roleId: updatedRole.id
                                }
                            });
                        }
                    }

                    if (user.employeeId) {
                        await tx.MST_ADM_Employee.update({
                            where: { id: user.employeeId },
                            data: {
                                roleId: updatedRole.id,
                                updateBy: body.updatedById,
                                updateAt: timestamp,
                            }
                        });
                    }
                }
            }

            if (components !== undefined) {
                const targetRoleId = updatedRole ? updatedRole.id : (await getClientAdminRole(tx, existingClient.clientId)).id;
                await roleComponentService.saveRoleComponent(tx, {
                    roleId: targetRoleId,
                    components
                }, {
                    clientId: existingClient.clientId,
                    role: 'Super Admin',
                    id: body.updatedById,
                    name: 'Super Admin',
                    grantingRoleId: null
                });
            }
        });

        return 'Client updated successfully';
    } catch (error) {
        throw commonErrorHandler(error, 'ClientService', 'updateClient');
    }
};

clientService.setClientActiveStatus = async (id, isActive, actor, { reason = null, remark = null } = {}) => {
    try {
        const isSuperAdmin = actor?.role === 'Super Admin' || actor?.role === 'SUPERADMIN' || actor?.isSuperAdmin === true || actor?.clientId === 1000 || actor?.clientId === 1001;
        if (!isSuperAdmin) {
            throw AppError.forbidden("You don't have permission to change client active status.");
        }

        return await prisma.$transaction(async (tx) => {
            const existingClient = await tx.MST_GBL_Client.findUnique({
                where: { id },
                select: { id: true, clientId: true, active: true, name: true }
            });

            if (!existingClient) throw AppError.notFound('Client not found');
            if (existingClient.clientId === 1000 && isActive === false) {
                throw AppError.unprocessable('Super Admin client cannot be deactivated');
            }

            const updatedClient = await tx.MST_GBL_Client.update({
                where: { id },
                data: {
                    active: isActive,
                    updateBy: actor?.id || actor?.name || null,
                    updateAt: new Date(),
                }
            });

            await tx.MST_GBL_Client_ActiveInactive_History.create({
                data: {
                    clientUuid: existingClient.id,
                    clientId: existingClient.clientId,
                    oldIsActive: existingClient.active,
                    newIsActive: isActive,
                    action: isActive ? 'ACTIVATE' : 'DEACTIVATE',
                    reason: reason || null,
                    remark: remark || null,
                    changedById: actor?.id || null,
                    changedBy: actor?.name || null,
                    changedByRole: actor?.role || null,
                }
            });

            if (!isActive) {
                await tx.MST_ADM_User_LoginHistory.updateMany({
                    where: {
                        user: { clientId: existingClient.clientId },
                        isActive: true,
                    },
                    data: {
                        isActive: false,
                        logoutAt: new Date(),
                    }
                });
            }

            return updatedClient;
        });
    } catch (error) {
        throw commonErrorHandler(error, 'ClientService', 'setClientActiveStatus');
    }
};

clientService.getClientActiveInactiveHistory = async (id, { page = 1, limit = 50 } = {}) => {
    try {
        const existingClient = await prisma.MST_GBL_Client.findUnique({
            where: { id },
            select: { id: true }
        });

        if (!existingClient) throw AppError.notFound('Client not found');

        const safePage = Number(page) > 0 ? Number(page) : 1;
        const safeLimit = Number(limit) > 0 ? Number(limit) : 50;

        const [data, totalRecords] = await Promise.all([
            prisma.MST_GBL_Client_ActiveInactive_History.findMany({
                where: { clientUuid: id },
                orderBy: { createdAt: 'desc' },
                skip: (safePage - 1) * safeLimit,
                take: safeLimit,
            }),
            prisma.MST_GBL_Client_ActiveInactive_History.count({
                where: { clientUuid: id },
            }),
        ]);

        return {
            message: 'Client active/inactive history loaded successfully',
            data: {
                data,
                totalRecords,
                totalPages: Math.ceil(totalRecords / safeLimit),
                currentPage: safePage,
            },
        };
    } catch (error) {
        throw commonErrorHandler(error, 'ClientService', 'getClientActiveInactiveHistory');
    }
};

module.exports = clientService;

