const router          = require("express").Router();
const { requestHandler } = require("../../../shared/http/reqHandler");
const authService     = require("../../../auth/auth.service");
const trackingService = require("./tracking.service");

/**
 * @swagger
 * tags:
 *   name: GPS Tracking
 *   description: Vehicle live tracking and history APIs
 *
 * @swagger
 * /tracking/live:
 *   get:
 *     summary: Get live status of all vehicles
 *     description: >
 *       Single table query — returns all vehicles with GPS status, trip info, and summary counts.
 *       Filters by vehicleNumber, segment, fleetTraffic, gpsStatus, vehicleStatus.
 *     tags: [GPS Tracking]
 *     security:
 *       - TokenAuth: []
 *     parameters:
 *       - in: query
 *         name: vehicleNumber
 *         schema: { type: string }
 *         description: Partial vehicle number search
 *       - in: query
 *         name: segment
 *         schema: { type: string }
 *         description: Segment name (e.g. MSIL-OWN)
 *       - in: query
 *         name: fleetTraffic
 *         schema: { type: string }
 *       - in: query
 *         name: gpsStatus
 *         schema:
 *           type: string
 *           enum: [Running, Stopped, Idle]
 *         description: Filter by GPS running status
 *       - in: query
 *         name: vehicleStatus
 *         schema: { type: string }
 *         description: Vehicle master status (e.g. Active)
 *     responses:
 *       200:
 *         description: Live tracking data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: "Live tracking" }
 *                 data:
 *                   type: object
 *                   properties:
 *                     summary:
 *                       type: object
 *                       properties:
 *                         total:      { type: integer, example: 3172 }
 *                         withGPS:    { type: integer, example: 2462 }
 *                         withoutGPS: { type: integer, example: 710 }
 *                         running:    { type: integer, example: 1214 }
 *                         stopped:    { type: integer, example: 1289 }
 *                         idle:       { type: integer, example: 353 }
 *                         offline:    { type: integer, example: 606 }
 *                     vehicles:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           vehicleId:     { type: string }
 *                           vehicleNumber: { type: string, example: "MH04JU5257" }
 *                           vehicleCode:   { type: string }
 *                           vehicleType:   { type: string }
 *                           segment:       { type: string }
 *                           fleetTraffic:  { type: string }
 *                           vehicleStatus: { type: string }
 *                           ownershipType: { type: string }
 *                           gpsProvider:   { type: string, example: "Axestrack" }
 *                           trip:
 *                             type: object
 *                             nullable: true
 *                             properties:
 *                               tripId:        { type: string }
 *                               tripNumber:    { type: string }
 *                               source:        { type: string }
 *                               destination:   { type: string }
 *                               status:        { type: string }
 *                               driverName:    { type: string }
 *                               driverContact: { type: string }
 *                           gps:
 *                             type: object
 *                             nullable: true
 *                             properties:
 *                               lat:          { type: number }
 *                               lng:          { type: number }
 *                               speed:        { type: number }
 *                               address:      { type: string }
 *                               city:         { type: string }
 *                               status:       { type: string, enum: [Running, Stopped, Idle] }
 *                               mainPower:    { type: boolean }
 *                               odometer:     { type: integer }
 *                               trackingTime: { type: string, format: date-time }
 *                               isOnline:     { type: boolean }
 *
 * @swagger
 * /tracking/vehicle/{vehicleNumber}:
 *   get:
 *     summary: Get single vehicle detail with current GPS and trip
 *     tags: [GPS Tracking]
 *     security:
 *       - TokenAuth: []
 *     parameters:
 *       - in: path
 *         name: vehicleNumber
 *         required: true
 *         schema: { type: string }
 *         example: "MH04JU5257"
 *     responses:
 *       200:
 *         description: Vehicle detail with GPS
 *       404:
 *         description: Vehicle not found
 *
 * @swagger
 * /tracking/history/{vehicleNumber}:
 *   get:
 *     summary: Get vehicle movement history for a date range
 *     description: >
 *       Returns route coordinates, movements, stoppages, and summary
 *       (running time, stopped time, total distance) from GPSData table.
 *     tags: [GPS Tracking]
 *     security:
 *       - TokenAuth: []
 *     parameters:
 *       - in: path
 *         name: vehicleNumber
 *         required: true
 *         schema: { type: string }
 *         example: "MH04JU5257"
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: string, format: date-time }
 *         example: "2026-03-19T00:00:00Z"
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: string, format: date-time }
 *         example: "2026-03-19T23:59:59Z"
 *     responses:
 *       200:
 *         description: History data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string }
 *                 data:
 *                   type: object
 *                   properties:
 *                     summary:
 *                       type: object
 *                       properties:
 *                         totalDistanceKm: { type: number, example: 113.9 }
 *                         runningTime:     { type: string, example: "3h 18m" }
 *                         stoppedTime:     { type: string, example: "20h 41m" }
 *                         idleTime:        { type: string, example: "0h 1m" }
 *                         totalPoints:     { type: integer }
 *                     route:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           lat:   { type: number }
 *                           lng:   { type: number }
 *                           speed: { type: number }
 *                           time:  { type: string, format: date-time }
 *                     movements:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           status:       { type: string, example: "Running" }
 *                           startTime:    { type: string, format: date-time }
 *                           endTime:      { type: string, format: date-time }
 *                           startAddress: { type: string }
 *                           endAddress:   { type: string }
 *                           distanceKm:   { type: number }
 *                           duration:     { type: string, example: "1h 23m" }
 *                     stoppages:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           status:       { type: string, example: "Stopped" }
 *                           startTime:    { type: string, format: date-time }
 *                           endTime:      { type: string, format: date-time }
 *                           startAddress: { type: string }
 *                           endAddress:   { type: string }
 *                           duration:     { type: string, example: "2h 58m" }
 *
 * @swagger
 * /tracking/trip/{tripId}:
 *   get:
 *     summary: Get tracking history for a specific trip
 *     description: >
 *       Uses trip start/end dates by default.
 *       User can override with custom date range via query params.
 *     tags: [GPS Tracking]
 *     security:
 *       - TokenAuth: []
 *     parameters:
 *       - in: path
 *         name: tripId
 *         required: true
 *         schema: { type: string, format: uuid }
 *       - in: query
 *         name: startDate
 *         schema: { type: string, format: date-time }
 *         description: Override trip start date
 *       - in: query
 *         name: endDate
 *         schema: { type: string, format: date-time }
 *         description: Override trip end date
 *     responses:
 *       200:
 *         description: Trip tracking history with trip info + route + movements + stoppages
 *       404:
 *         description: Trip not found
 */

router.all("*", authService.validate);

router.get("/live", requestHandler(async (req) => {
    return trackingService.getLive({
        clientId: req.user.clientId,
        filters:  req.query
    });
}));

router.get("/vehicle/:vehicleNumber", requestHandler(async (req) => {
    return trackingService.getVehicleDetail({
        vehicleNumber: req.params.vehicleNumber,
        clientId:      req.user.clientId
    });
}));

router.get("/history/:vehicleNumber", requestHandler(async (req) => {
    return trackingService.getHistory({
        clientId:      req.user.clientId,
        vehicleNumber: req.params.vehicleNumber,
        startDate:     req.query.startDate,
        endDate:       req.query.endDate
    });
}));

router.get("/trip/:tripId", requestHandler(async (req) => {
    return trackingService.getTripTracking({
        clientId:  req.user.clientId,
        tripId:    req.params.tripId,
        startDate: req.query.startDate,
        endDate:   req.query.endDate
    });
}));

module.exports = router;
