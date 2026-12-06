const router = require('express').Router();
const { requestHandler } = require('../shared/http/reqHandler');
const authService = require('./auth.service');

/**
 * @swagger
 * components:
 *   securitySchemes:
 *     TokenAuth:
 *       type: apiKey
 *       in: header
 *       name: Authorization
 *       description: Enter token directly (no "Bearer" prefix)
 *   schemas:
 *     Login:
 *       type: object
 *       required:
 *         - userId
 *         - password
 *       properties:
 *         userId:
 *           type: string
 *           example: superadmin@gmail.com
 *         password:
 *           type: string
 *           description: Encrypted password. Preferred format is "<ivBase64>:<cipherBase64>". Legacy separate `iv` is still supported.
 *           example: "K4RQbNMIV6GTWGZjbHvD+A==:m1K2H5m6X5w0lK3iYhQ6rw=="
 *         iv:
 *           type: string
 *           description: Optional legacy IV. Not required when password already contains IV inline.
 *     UserData:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         name:
 *           type: string
 *         email:
 *           type: string
 *         userId:
 *           type: string
 *         mobile:
 *           type: string
 *         hasMpin:
 *           type: boolean
 *           description: Indicates whether the user has already set an MPIN.
 *         lastLogin:
 *           type: string
 *           format: date-time
 *     LoginResponse:
 *       type: object
 *       properties:
 *         status:
 *           type: string
 *           example: success
 *         data:
 *           type: object
 *           properties:
 *             userData:
 *               $ref: '#/components/schemas/UserData'
 *             token:
 *               type: string
 *     LogoutResponse:
 *       type: object
 *       properties:
 *         status:
 *           type: string
 *           example: success
 *         message:
 *           type: string
 *           example: Logged Out
 *     ActiveSession:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *         sessionToken:
 *           type: string
 *         device:
 *           type: string
 *         platform:
 *           type: string
 *         loginSource:
 *           type: string
 *         timestamp:
 *           type: string
 *           format: date-time
 *         expiresAt:
 *           type: string
 *           format: date-time
 *         ipAddress:
 *           type: string
 *         lastActivityAt:
 *           type: string
 *           format: date-time
 *         isCurrentSession:
 *           type: boolean
 *     ActiveSessionsResponse:
 *       type: object
 *       properties:
 *         status:
 *           type: string
 *           example: success
 *         data:
 *           type: object
 *           properties:
 *             total:
 *               type: integer
 *             sessions:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/ActiveSession'
 */

/**
 * @swagger
 * tags:
 *  name: Auth
 *  description: Authentication related APIs
 */

/**
 * @swagger
 * /auth/login:
 *   post:
 *     summary: Login to the system
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Login'
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LoginResponse'
 *       401:
 *         description: Unauthorized
 */

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: Logout from the system
 *     tags: [Auth]
 *     security:
 *     - TokenAuth: []
 *     - CompanyHeader: []
 *     - RoleHeader: []
 *     - BranchHeader: []
 *     responses:
 *       200:
 *         description: Logout successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LogoutResponse'
 *       401:
 *         description: Unauthorized - token missing or invalid
 */

/**
 * @swagger
 * /auth/active-sessions:
 *   get:
 *     summary: Get active sessions of logged-in user
 *     tags: [Auth]
 *     security:
 *     - TokenAuth: []
 *     responses:
 *       200:
 *         description: Active sessions fetched successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ActiveSessionsResponse'
 *       401:
 *         description: Unauthorized
 */

/**
 * @swagger
 * /auth/logout-session/{sessionId}:
 *   post:
 *     summary: Logout a specific active session
 *     tags: [Auth]
 *     security:
 *     - TokenAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Session logged out successfully
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Active session not found
 */

/**
 * @swagger
 * /auth/logout-all-sessions:
 *   post:
 *     summary: Logout all active sessions of logged-in user
 *     tags: [Auth]
 *     security:
 *     - TokenAuth: []
 *     responses:
 *       200:
 *         description: Logged out from all sessions
 *       401:
 *         description: Unauthorized
 */

/**
 * @swagger
 * /auth/switch-role:
 *   post:
 *     summary: Switch user role
 *     tags: [Auth]
 *     security:
 *     - TokenAuth: []
 *     - CompanyHeader: []
 *     - RoleHeader: []
 *     - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               roleId:
 *                 type: string
 *                 example: "role-id-123"
 *     responses:
 *       200:
 *         description: Role switched successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 */

router.post('/login', requestHandler(async (req) => {
    const { body, cookies, headers, clientIp } = req;
    return authService.login(body, cookies, headers, clientIp);
}));

router.post('/switch-role', authService.validate, requestHandler(async (req) => {
    const { body, user, headers } = req;
    return authService.switchRole(body, user, headers);
}));

router.post('/logout', requestHandler(async (req) => {
    const { cookies, headers } = req;
    return authService.logout(cookies, headers);
}));

router.get('/active-sessions', authService.validate, requestHandler(async (req) => {
    return authService.getActiveSessions(req.user.id, req.token);
}));

router.post('/logout-session/:sessionId', authService.validate, requestHandler(async (req) => {
    return authService.logoutSessionById(req.user.id, req.params.sessionId);
}));

router.post('/logout-all-sessions', authService.validate, requestHandler(async (req) => {
    const message = await authService.logoutAllSessions(req.user.id);
    return { message };
}));

// Temporarily disabled to prevent unauthenticated super-admin creation.
// router.post('/createSuperAdmin', requestHandler(async (req) => {
//     return authService.createSuperAdmin(req.body);
// }));

router.get('/ui-labels', authService.validate, requestHandler(async (req) => {
    return authService.getUiLabels(req.lang);
}));

router.post('/change-language', authService.validate, requestHandler(async (req) => {
    return authService.changeLanguage({
        userId: req.user.id,
        roleId: req.headers['role'] || req.user.defaultRoleId,
        langCode: req.body.langCode,
        headers: req.headers,
    });
}));

module.exports = router;
