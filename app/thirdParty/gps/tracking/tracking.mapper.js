const haversine = (lat1, lon1, lat2, lon2) => {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2
        + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
        * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const msToHHMM = (ms) => {
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    return `${h}h ${m}m`;
};

const GPS_OFFLINE_THRESHOLD_MS = 30 * 60 * 1000;

const isOnline = (trackingTime) => {
    if (!trackingTime) {
        return false;
    }
    return (Date.now() - new Date(trackingTime)) < GPS_OFFLINE_THRESHOLD_MS;
};

const deriveLiveGpsStatus = (vehicle) => {
    if (!vehicle.gpsProvider) {
        return "No GPS";
    }

    if (!isOnline(vehicle.trackingTime)) {
        return "Offline";
    }

    return Number(vehicle.speed) > 0 ? "Running" : "Stopped";
};

function processHistory(locations) {
    const movements = [];
    const stoppages = [];
    let totalDistanceKm = 0;
    let runningMs = 0;
    let stoppedMs = 0;
    let idleMs = 0;
    let currentSegment = null;

    for (let i = 0; i < locations.length; i += 1) {
        const curr = locations[i];
        const prev = locations[i - 1];

        if (prev) {
            const distKm = haversine(prev.latitude, prev.longitude, curr.latitude, curr.longitude);
            const timeDiffMs = new Date(curr.trackingTime) - new Date(prev.trackingTime);
            totalDistanceKm += distKm;

            if (curr.speed > 5) {
                runningMs += timeDiffMs;
            } else if (curr.speed > 0) {
                idleMs += timeDiffMs;
            } else {
                stoppedMs += timeDiffMs;
            }
        }

        const status = curr.speed > 5 ? "Running" : curr.speed > 0 ? "Idle" : "Stopped";

        if (!currentSegment || currentSegment.status !== status) {
            if (currentSegment) {
                currentSegment.endTime = curr.trackingTime;
                currentSegment.endAddress = curr.address;
                currentSegment.duration = msToHHMM(new Date(curr.trackingTime) - new Date(currentSegment.startTime));
                currentSegment.distanceKm = Math.round(currentSegment.distanceKm * 10) / 10;

                if (currentSegment.status === "Running") {
                    movements.push(currentSegment);
                } else {
                    stoppages.push(currentSegment);
                }
            }

            currentSegment = {
                status,
                startTime: curr.trackingTime,
                startAddress: curr.address,
                lat: curr.latitude,
                lng: curr.longitude,
                distanceKm: 0,
            };
        } else if (prev) {
            currentSegment.distanceKm += haversine(prev.latitude, prev.longitude, curr.latitude, curr.longitude);
        }
    }

    if (currentSegment && locations.length) {
        const last = locations[locations.length - 1];
        currentSegment.endTime = last.trackingTime;
        currentSegment.endAddress = last.address;
        currentSegment.duration = msToHHMM(new Date(last.trackingTime) - new Date(currentSegment.startTime));
        currentSegment.distanceKm = Math.round(currentSegment.distanceKm * 10) / 10;

        if (currentSegment.status === "Running") {
            movements.push(currentSegment);
        } else {
            stoppages.push(currentSegment);
        }
    }

    return {
        summary: {
            totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
            runningTime: msToHHMM(runningMs),
            stoppedTime: msToHHMM(stoppedMs),
            idleTime: msToHHMM(idleMs),
            totalPoints: locations.length,
        },
        route: locations.map((location) => ({
            lat: location.latitude,
            lng: location.longitude,
            speed: location.speed,
            time: location.trackingTime,
        })),
        movements,
        stoppages,
    };
}

function formatDate(date) {
    if (!date) {
        return null;
    }

    return new Date(date).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
    }).replace(",", "").replace(/\//g, " ");
}

function formatLastUpdate(date) {
    if (!date) {
        return null;
    }

    return new Date(date).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).replace(",", "");
}

function calcStoppedSince(trackingTime) {
    if (!trackingTime) {
        return null;
    }

    const diffMs = Date.now() - new Date(trackingTime).getTime();
    const hrs = Math.floor(diffMs / (1000 * 60 * 60));
    const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    return `${String(hrs).padStart(2, "0")} hrs:${String(mins).padStart(2, "0")} min`;
}

function buildLiveTrackingResponse(vehicles) {
    const vehiclesWithStatus = vehicles.map((vehicle) => ({
        ...vehicle,
        gpsStatus: deriveLiveGpsStatus(vehicle),
    }));

    const summary = {
        total: vehiclesWithStatus.length,
        withGPS: vehiclesWithStatus.filter((vehicle) => vehicle.lat).length,
        withoutGPS: vehiclesWithStatus.filter((vehicle) => !vehicle.lat).length,
        noGPS: vehiclesWithStatus.filter((vehicle) => vehicle.gpsStatus === "No GPS").length,
        running: vehiclesWithStatus.filter((vehicle) => vehicle.gpsStatus === "Running").length,
        stopped: vehiclesWithStatus.filter((vehicle) => vehicle.gpsStatus === "Stopped").length,
        offline: vehiclesWithStatus.filter((vehicle) => vehicle.gpsStatus === "Offline").length,
    };

    return {
        message: "Live tracking",
        data: {
            summary,
            vehicles: vehiclesWithStatus.map((vehicle) => ({
                id: String(vehicle.vehicleId),
                vehicleNo: vehicle.vehicleNumber || "",
                status: vehicle.vehicleStatus || "",
                lat: vehicle.lat ?? null,
                lng: vehicle.lng ?? null,
                speed: vehicle.speed ?? 0,
                ignition: vehicle.mainPower ?? false,
                heading: vehicle.heading ?? 0,
                vehicleType: vehicle.vehicleType || "",
                segment: vehicle.segment || "",
                container: vehicle.container || "",
                fleet: vehicle.fleetTraffic || "",
                owner: vehicle.ownershipType || "",
                customerName: vehicle.customerName || "",
                statusDate: formatDate(vehicle.statusDate || vehicle.trackingTime),
                gpsProvider: vehicle.gpsProvider || "",
                gpsStatus: vehicle.gpsStatus || "",
                gpsDateTime: formatDate(vehicle.trackingTime),
                receivedDateTime: formatDate(vehicle.createdTime || vehicle.trackingTime),
                lastLocationTime: formatDate(vehicle.trackingTime),
                address: vehicle.address || "",
                driver: vehicle.driverName || "",
                driverMobile: vehicle.driverContact || "",
                tripStatus: vehicle.tripStatus || "",
                lastUpdate: formatLastUpdate(vehicle.trackingTime),
                stoppedSince: vehicle.gpsStatus === "Stopped" ? calcStoppedSince(vehicle.trackingTime) : null,
                alertCount: vehicle.alertCount ?? 0,
            })),
        },
    };
}

function buildVehicleDetailResponse(vehicle) {
    const gpsStatus = deriveLiveGpsStatus(vehicle);

    return {
        message: "Vehicle detail",
        data: {
            vehicleId: vehicle.vehicleId,
            vehicleNumber: vehicle.vehicleNumber,
            vehicleCode: vehicle.vehicleCode,
            vehicleType: vehicle.vehicleType,
            segment: vehicle.segment,
            fleetTraffic: vehicle.fleetTraffic,
            vehicleStatus: vehicle.vehicleStatus,
            ownershipType: vehicle.ownershipType,
            gpsProvider: vehicle.gpsProvider,
            trip: vehicle.tripId ? {
                tripId: vehicle.tripId,
                tripNumber: vehicle.tripNumber,
                source: vehicle.tripSource,
                destination: vehicle.tripDest,
                status: vehicle.tripStatus,
                driverName: vehicle.driverName,
                driverContact: vehicle.driverContact,
            } : null,
            gps: vehicle.lat ? {
                lat: vehicle.lat,
                lng: vehicle.lng,
                speed: vehicle.speed,
                address: vehicle.address,
                city: vehicle.city,
                status: gpsStatus,
                mainPower: vehicle.mainPower,
                odometer: vehicle.odometer,
                trackingTime: vehicle.trackingTime,
                isOnline: isOnline(vehicle.trackingTime),
            } : null,
            updatedAt: vehicle.updatedAt,
        },
    };
}

function buildTripTrackingResponse(trip, vehicleNumber, historyData) {
    return {
        message: "Trip tracking data",
        data: {
            trip: {
                tripId: trip.id,
                tripNumber: trip.tripNumber,
                source: trip.source,
                destination: trip.destination,
                startDate: trip.startDate,
                endDate: trip.endDate,
                status: trip.status?.codeValue || null,
                vehicleNumber,
                driverName: trip.driverName || null,
                driverContact: trip.driverContact || null,
                driverCode: trip.driverCode || null,
            },
            ...(historyData.data || {}),
        },
    };
}

module.exports = {
    processHistory,
    buildLiveTrackingResponse,
    buildVehicleDetailResponse,
    buildTripTrackingResponse,
};
