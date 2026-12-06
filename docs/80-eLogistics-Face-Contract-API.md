# 80 eLogistics API Documentation

## Authentication, Face Recognition, AI, Contract Rate and Booking APIs

**Version:** 1.0  
**Updated On:** April 13, 2026  
**Environment:** Public API  
**Base URL:** `https://dev.loginetra.com/api`

---

## 1. Introduction

This document provides the API specifications for the following public modules:

- Authentication
- Face Recognition
- AI
- Contract Rate
- Booking
- Standard APIs (Booking, GC, Trip Allocation, Ship Point)

All request and response formats mentioned below are for public API consumption.

---

## 2. Authentication

### 2.1 Login

**Method:** `POST`  
**Endpoint:** `/auth/login`  
**Content-Type:** `application/json`

**Description:**  
Authenticates the user and returns an access token along with user details.

**Request Body**
```json
{
  "userId": "superadmin@gmail.com",
  "password": "123"
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| userId | string | Yes | User login ID |
| password | string | Yes | User password |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/auth/login" \
  -H "accept: application/json" \
  -H "Content-Type: application/json" \
  -d "{\"userId\":\"superadmin@gmail.com\",\"password\":\"123\"}"
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Login Successfully",
    "userData": {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "name": "Super Admin",
      "email": "superadmin@gmail.com",
      "userId": "superadmin@gmail.com",
      "mobile": "9999999999",
      "lastLogin": "2026-04-03T10:00:00.000Z"
    },
    "token": "<jwt-token>"
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "Invalid credentials"
}
```

---

### 2.2 Logout

**Method:** `POST`  
**Endpoint:** `/auth/logout`

**Headers**
```http
accept: application/json
Authorization: <token>
```

**Description:**  
Logs out the currently active user session.

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/auth/logout" \
  -H "accept: application/json" \
  -H "Authorization: <token>"
```

**Success Response**
```json
{
  "status": "success",
  "message": "Logged Out"
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "Unauthorized"
}
```

---

### 2.3 Generate OTP

**Method:** `POST`  
**Endpoint:** `/public/otpGenerate`  
**Content-Type:** `application/json`

**Description:**  
Generates OTP for the given mobile number for password or MPIN reset flow.  
This API sends the same OTP through both:
- SMS
- WhatsApp

The API is rate-limited to 3 requests per 30 minutes per mobile number.

**Request Body**
```json
{
  "mobile": "9876543210",
  "purpose": "FORGOT_MPIN"
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| mobile | string | Yes | Registered mobile number of the user |
| purpose | string | Yes | Allowed values: `FORGOT_PASSWORD`, `FORGOT_MPIN` |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/public/otpGenerate" \
  -H "accept: application/json" \
  -H "Content-Type: application/json" \
  -d '{
    "mobile": "9876543210",
    "purpose": "FORGOT_MPIN"
  }'
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Otp Generated successfully",
    "otpExpiry": "2026-05-08T10:30:00.000Z",
    "purpose": "FORGOT_MPIN"
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "Mobile number is required"
}
```

**Rate Limit Error Response**
```json
{
  "status": "error",
  "message": "Too many OTP requests. Try again after 30 minutes."
}
```

---

## 3. Face Recognition

**Common Headers**
```http
accept: application/json
Authorization: <token>
```

### 3.1 Register Face

**Method:** `POST`  
**Endpoint:** `/face/register`  
**Content-Type:** `multipart/form-data`

**Description:**  
Registers a face for an entity using three mandatory images: `front`, `left`, and `right`.  
The system validates face presence, checks for duplicate faces across the client, generates embeddings, uploads images to GCS, and saves the registration.

**Flow:**
1. Face detect on all three images (no face / multiple faces → 400)
2. `isExternal=false` → entity exist check in master table
3. Already registered check → 400 if exists (use re-register API)
4. GCS upload
5. Python embedding generate
6. Duplicate check via pgvector HNSW (≥50% match with another entity → block)
7. Embedding save
8. `isExternal=false` → photoUrl + faceRegistered update in master table

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| entityId | string | Yes | Unique entity ID |
| entityType | string | Yes | Allowed values: `DRIVER`, `VENDOR`, `EMPLOYEE` |
| name | string | Yes | Entity name |
| code | string | Yes | Entity code |
| isExternal | boolean | No | Default `false`. `true` = third-party call, skips all master data operations |
| front | file | Yes | Front face image (JPEG/PNG/WEBP, max 5MB) |
| left | file | Yes | Left face image (JPEG/PNG/WEBP, max 5MB) |
| right | file | Yes | Right face image (JPEG/PNG/WEBP, max 5MB) |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/face/register" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "Content-Type: multipart/form-data" \
  -F "entityId=550e8400-e29b-41d4-a716-446655440000" \
  -F "entityType=DRIVER" \
  -F "name=Raju Kumar" \
  -F "code=DRV-2024-001" \
  -F "isExternal=false" \
  -F "front=@front.jpg;type=image/jpeg" \
  -F "left=@left.jpg;type=image/jpeg" \
  -F "right=@right.jpg;type=image/jpeg"
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Face registered successfully",
    "data": {
      "entityId": "550e8400-e29b-41d4-a716-446655440000",
      "entityType": "DRIVER",
      "name": "Raju Kumar",
      "code": "DRV-2024-001",
      "imageUrl": "https://storage.googleapis.com/.../FRONT/front.jpg",
      "imageUrls": {
        "front": "https://storage.googleapis.com/.../FRONT/front.jpg",
        "left": "https://storage.googleapis.com/.../LEFT/left.jpg",
        "right": "https://storage.googleapis.com/.../RIGHT/right.jpg"
      },
      "registeredAt": "2026-04-03T12:15:20.000Z"
    }
  }
}
```

**Error Responses**

| HTTP | Scenario | Message |
|---|---|---|
| 400 | Missing required field | `front image is required` |
| 400 | No face detected | `No face detected in the front image.` |
| 400 | Already registered | `Face already registered for this DRIVER (DRV-2024-001). Use re-register API.` |
| 400 | Duplicate face | `Duplicate face detected! 100.0% match found with DRIVER: DRV-2024-001 - Raju Kumar` |
| 404 | Entity not found (internal) | `DRIVER not found` |

---

### 3.2 Re-Register Face

**Method:** `POST`  
**Endpoint:** `/face/re-register`  
**Content-Type:** `multipart/form-data`

**Description:**  
Replaces an existing face registration for an entity using three mandatory images.  
The old embedding is deactivated and a new one is saved. Use this when the previously registered face needs to be updated.

**Flow:**
1. Face detect on all three images (no face / multiple faces → 400)
2. `isExternal=false` → entity exist check in master table
3. Not registered check → 404 if no active registration exists (use register API first)
4. GCS upload (new images)
5. Python embedding generate
6. Duplicate check excluding self (≥50% match with another entity → block)
7. Old embedding deactivated → new embedding inserted
8. `isExternal=false` → photoUrl + faceRegistered update in master table

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| entityId | string | Yes | Unique entity ID |
| entityType | string | Yes | Allowed values: `DRIVER`, `VENDOR`, `EMPLOYEE` |
| name | string | Yes | Entity name |
| code | string | Yes | Entity code |
| isExternal | boolean | No | Default `false`. `true` = third-party call, skips all master data operations |
| front | file | Yes | Front face image (JPEG/PNG/WEBP, max 5MB) |
| left | file | Yes | Left face image (JPEG/PNG/WEBP, max 5MB) |
| right | file | Yes | Right face image (JPEG/PNG/WEBP, max 5MB) |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/face/re-register" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "Content-Type: multipart/form-data" \
  -F "entityId=550e8400-e29b-41d4-a716-446655440000" \
  -F "entityType=DRIVER" \
  -F "name=Raju Kumar" \
  -F "code=DRV-2024-001" \
  -F "isExternal=false" \
  -F "front=@front.jpg;type=image/jpeg" \
  -F "left=@left.jpg;type=image/jpeg" \
  -F "right=@right.jpg;type=image/jpeg"
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Face re-registered successfully",
    "data": {
      "entityId": "550e8400-e29b-41d4-a716-446655440000",
      "entityType": "DRIVER",
      "name": "Raju Kumar",
      "code": "DRV-2024-001",
      "imageUrl": "https://storage.googleapis.com/.../FRONT/front.jpg",
      "imageUrls": {
        "front": "https://storage.googleapis.com/.../FRONT/front.jpg",
        "left": "https://storage.googleapis.com/.../LEFT/left.jpg",
        "right": "https://storage.googleapis.com/.../RIGHT/right.jpg"
      },
      "updatedAt": "2026-04-03T12:20:10.000Z"
    }
  }
}
```

**Error Responses**

| HTTP | Scenario | Message |
|---|---|---|
| 400 | No face detected | `No face detected in the front image.` |
| 400 | Duplicate face with another entity | `Duplicate face detected! 95.0% match found with DRIVER: DRV-2024-002 - Anil Singh` |
| 404 | Not registered yet | `Face is not registered for this DRIVER. Please register face first.` |
| 404 | Entity not found (internal) | `DRIVER not found` |

---

### 3.3 Verify Face

**Method:** `POST`  
**Endpoint:** `/face/verify`  
**Content-Type:** `multipart/form-data`

**Description:**  
Verifies a face image. Supports two modes controlled by the `oneToOne` flag.

**Modes:**

| Mode | `oneToOne` | Behaviour |
|---|---|---|
| **1:N** (default) | `false` | Matches the uploaded face against **all** active registered faces for the given `entityType`. Returns the best match. |
| **1:1** | `true` | Matches the uploaded face **only** against the registered face of the specific `entityCode`. If that entity has no registered face → 400 error. |

**Flow (1:N mode):**
1. Face detect
2. Check that at least one face is registered for `entityType` → 404 if none
3. Verify image → GCS upload (always saved)
4. Python embedding
5. pgvector cosine match against all active faces of that type
6. Return best match or no-match

**Flow (1:1 mode):**
1. `entityType` + `entityCode` are required
2. Look up face registration by `entityCode` → if not found → **400: Face not registered, please register first**
3. Verify image → GCS upload
4. Python embedding
5. pgvector cosine match only against that specific entity's embedding
6. Return match or no-match

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| entityType | string | Yes | Allowed values: `DRIVER`, `VENDOR`, `EMPLOYEE` |
| oneToOne | boolean | No | Default `false`. Set `true` for 1:1 verification |
| entityCode | string | Conditional | **Required when `oneToOne=true`**. The entity code to match against |
| file | file | Yes | Face image for verification (JPEG/PNG/WEBP, max 5MB) |

**Sample cURL — 1:N (default)**
```bash
curl -X POST "https://dev.loginetra.com/api/face/verify" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "Content-Type: multipart/form-data" \
  -F "entityType=DRIVER" \
  -F "file=@verify.jpg;type=image/jpeg"
```

**Sample cURL — 1:1**
```bash
curl -X POST "https://dev.loginetra.com/api/face/verify" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "Content-Type: multipart/form-data" \
  -F "entityType=DRIVER" \
  -F "oneToOne=true" \
  -F "entityCode=DRV-2024-001" \
  -F "file=@verify.jpg;type=image/jpeg"
```

**Match Response**
```json
{
  "status": "success",
  "data": {
    "message": "Face verified successfully for DRV-2024-001 - Raju Kumar (92.5% match)",
    "data": {
      "isMatch": true,
      "confidence": 92.5,
      "entityId": "550e8400-e29b-41d4-a716-446655440000",
      "entityType": "DRIVER",
      "name": "Raju Kumar",
      "code": "DRV-2024-001",
      "verifyImageUrl": "https://storage.googleapis.com/.../VERIFY/verify.jpg",
      "registeredImageUrl": "https://storage.googleapis.com/.../FRONT/front.jpg",
      "verifiedAt": "2026-04-03T12:18:30.000Z"
    }
  }
}
```

**No Match Response**
```json
{
  "status": "success",
  "data": {
    "message": "Face verification failed (41.2% match - below threshold)",
    "data": {
      "isMatch": false,
      "confidence": 41.2,
      "entityId": null,
      "entityType": "DRIVER",
      "name": null,
      "code": null,
      "verifyImageUrl": "https://storage.googleapis.com/.../VERIFY/verify.jpg",
      "registeredImageUrl": null,
      "verifiedAt": "2026-04-03T12:18:30.000Z"
    }
  }
}
```

**Error Responses**

| HTTP | Scenario | Message |
|---|---|---|
| 400 | No face detected | `No face detected in the image.` |
| 400 | `oneToOne=true` but `entityCode` missing | `entityCode is required for 1:1 verification` |
| 400 | 1:1 mode — entity not registered | `Face not registered for DRIVER with code 'DRV-2024-001'. Please register first.` |
| 404 | 1:N mode — no faces registered at all | `No face registered for entityType DRIVER` |

---

### 3.4 Face Status

**Method:** `GET`  
**Endpoint:** `/face/status/{entityType}/{entityId}`

**Description:**  
Checks whether an active face registration exists for the given entity.

**Path Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| entityType | string | Yes | `DRIVER`, `VENDOR`, `EMPLOYEE` |
| entityId | string | Yes | Unique entity ID |

**Sample cURL**
```bash
curl -X GET "https://dev.loginetra.com/api/face/status/DRIVER/550e8400-e29b-41d4-a716-446655440000" \
  -H "accept: application/json" \
  -H "Authorization: <token>"
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Face is registered for this entity"
  }
}
```

---

## 4. AI APIs

**Common Headers**
```http
accept: application/json
Authorization: <token>
company: 80-logistic
```

### 4.1 Extract Tyre Number

**Method:** `POST`  
**Endpoint:** `/ai/extract-tyre-number`  
**Content-Type:** `multipart/form-data`

**Description:**  
Extracts tyre number text from an uploaded image.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| image | file | Yes | Tyre image |
| mode | string | No | Allowed values: `rapid`, `accurate` |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/extract-tyre-number" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "image=@tyre.jpg;type=image/jpeg" \
  -F "mode=rapid"
```

**Success Response**
```json
{
  "status": "success",
  "message": "Tyre number extracted successfully",
  "data": {
    "status": "success",
    "data": {
      "tyre_number": "MRF123456",
      "confidence": 0.98
    },
    "imagePath": "80/AI/Tyre/1713000000000-tyre.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-tyre.jpg"
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "Image file is required."
}
```

---

### 4.2 Detect Person With Logo And Uniform

**Method:** `POST`  
**Endpoint:** `/ai/detect-person-with-logo-and-uniform`  
**Content-Type:** `multipart/form-data`

**Description:**  
Detects people in the image and identifies whether logo/uniform is present.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| file | file | Yes | Image to analyse |
| return_image | boolean | No | If `true`, returns base64 annotated image |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/detect-person-with-logo-and-uniform" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "file=@people.jpg;type=image/jpeg" \
  -F "return_image=false"
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 200
    },
    "message": "Detected 4 humans (4 with logo)",
    "data": {
      "total_humans": 4,
      "humans_with_logo": 4,
      "humans_without_logo": 0,
      "humans_info": [
        {
          "has_logo": true,
          "bbox": [696, 219, 1198, 1590]
        }
      ]
    },
    "imagePath": "80/AI/logoAndUniformDetection/1713000000000-people.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-people.jpg"
  }
}
```

**Error Response**
```json
{
  "status": {
    "code": 400
  },
  "message": "Person is missing.",
  "data": null,
  "imagePath": "80/AI/logoAndUniformDetection/1713000000000-people.jpg",
  "imageUrl": "https://storage.googleapis.com/.../1713000000000-people.jpg"
}
```

---

### 4.3 Extract Container Number

**Method:** `POST`  
**Endpoint:** `/ai/extract-container-number`  
**Content-Type:** `multipart/form-data`

**Description:**  
Extracts container number from an uploaded container image.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| image | file | Yes | Container image |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/extract-container-number" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "image=@container.jpg;type=image/jpeg"
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 200
    },
    "message": "Container number extracted",
    "data": {
      "container_number": "AM8572"
    },
    "imagePath": "80/AI/Container/1713000000000-container.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-container.jpg"
  }
}
```

---

### 4.4 Recognize License Plate

**Method:** `POST`  
**Endpoint:** `/ai/recognize-license-plate`  
**Content-Type:** `multipart/form-data`

**Description:**  
Recognizes license plate number from a vehicle image.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| image | file | Yes | Vehicle image |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/recognize-license-plate" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "image=@number-plate.jpg;type=image/jpeg"
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 200
    },
    "message": "License plate detected: DL 09 8155",
    "data": {
      "plate_number": "DL 09 8155",
      "plate_detected": true,
      "full_text": "",
      "raw_ocr": null
    },
    "imagePath": "80/AI/LicensePlate/1713000000000-plate.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-plate.jpg"
  }
}
```

---

### 4.5 Loading Truck With Vehicle Plate (Validate Number Plate With Human Detect)

**Method:** `POST`  
**Endpoint:** `/ai/loading_truck_with_vehicle_plate`  
**Content-Type:** `multipart/form-data`

**Description:**  
Validates vehicle image for number plate workflow and checks expected human pose constraints.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| image | file | Yes | Vehicle image |
| image_base64 | string | No | Optional base64 image string; keep empty when file is uploaded |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/loading_truck_with_vehicle_plate" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "image=@number-plate-only.jpg;type=image/jpeg" \
  -F "image_base64="
```

**Success / Validation Response**
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 400
    },
    "message": "center image is missing.",
    "data": {
      "errors": [
        {
          "code": "invalid_pose",
          "field": "front",
          "filename": "front akshit.jpg",
          "expected": "center",
          "detected": "right",
          "yaw": "RIGHT 4 deg"
        }
      ]
    },
    "imagePath": "80/AI/VehicleValidation/1713000000000-number-plate-only.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-number-plate-only.jpg"
  }
}
```

**Forwarded Error Response**
```json
{
  "status": {
    "code": 400
  },
  "message": "Person is missing.",
  "data": null,
  "imagePath": "80/AI/VehicleValidation/1713000000000-number-plate-only.jpg",
  "imageUrl": "https://storage.googleapis.com/.../1713000000000-number-plate-only.jpg"
}
```

---

### 4.6 Check Duplicate Image

**Method:** `POST`  
**Endpoint:** `/ai/check-duplicate-image`  
**Content-Type:** `multipart/form-data`

**Description:**  
Generates pHash embedding for the uploaded image, checks whether the image already exists for the same client, and saves the embedding record when no duplicate is found.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| folderName | string | Yes | Logical folder name under which duplicate check should be tracked |
| image | file | Yes | Image file to check |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/check-duplicate-image" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "folderName=delivery-proof" \
  -F "image=@phase-embedding.jpg;type=image/jpeg"
```

**Duplicate Found Response**
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 200
    },
    "message": "Duplicate image found",
    "data": {
      "folderName": "delivery-proof",
      "pHash": "e5c068607275d677",
      "isDuplicate": true,
      "matchedAgainst": {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "folderName": "delivery-proof",
        "bucketName": "my-app-bucket",
        "imageName": "1713000000000-phase-embedding.jpg",
        "pHash": "e5c068607275d677",
        "source": "GCS",
        "createdAt": "2026-04-13T10:00:00.000Z"
      }
    },
    "imagePath": "80/AI/DuplicateImage/delivery-proof/1713000000000-phase-embedding.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-phase-embedding.jpg"
  }
}
```

**No Duplicate Response**
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 200
    },
    "message": "No duplicate image found. Embedding saved successfully.",
    "data": {
      "folderName": "delivery-proof",
      "pHash": "e5c068607275d677",
      "isDuplicate": false,
      "matchedAgainst": null
    },
    "imagePath": "80/AI/DuplicateImage/delivery-proof/1713000000000-phase-embedding.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-phase-embedding.jpg"
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "folderName is required"
}
```

---

### 4.7 Bulk Save Folder Embeddings

**Method:** `POST`  
**Endpoint:** `/ai/bulk-save-folder-embeddings`  
**Content-Type:** `application/json`

**Description:**  
Bulk saves precomputed folder embeddings for the authenticated client. This API is intended for sync/push use cases where image name and pHash are already available.

**Request Body**
```json
{
  "records": [
    {
      "bucketName": "backup_ap",
      "folderName": "SaathiApp",
      "image": "1713000000000-sample.jpg",
      "pHash": "e5c068607275d677"
    }
  ]
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| records | array | Yes | Array of folder embedding records |
| records[].bucketName | string | Yes | Source bucket name |
| records[].folderName | string | Yes | Allowed values: `SaathiApp`, `ChallanGeneration`, `ChallanOwnerBrokerDoc`, `ConveyanceExpense`, `FMDocuments`, `FOBDocuments`, `VendorMaster`, `HUBApp`, `FODDocuments` |
| records[].image | string | Yes | Image file name |
| records[].pHash | string | Yes | Precomputed perceptual hash |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/bulk-save-folder-embeddings" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: application/json" \
  -d '{
    "records": [
      {
        "bucketName": "backup_ap",
        "folderName": "SaathiApp",
        "image": "1713000000000-sample.jpg",
        "pHash": "e5c068607275d677"
      }
    ]
  }'
```

**Success Response**
```json
{
  "status": {
    "code": 200
  },
  "message": "Folder embeddings processed successfully",
  "data": {
    "receivedCount": 1,
    "uniqueCount": 1,
    "insertedCount": 1,
    "skippedCount": 0,
    "skippedRecords": []
  }
}
```

**Partial Skip Response**
```json
{
  "status": {
    "code": 200
  },
  "message": "Folder embeddings processed successfully",
  "data": {
    "receivedCount": 2,
    "uniqueCount": 1,
    "insertedCount": 0,
    "skippedCount": 2,
    "skippedRecords": [
      {
        "index": 1,
        "imageName": "1713000000001-sample.jpg",
        "pHash": "e5c068607275d677",
        "reason": "DUPLICATE_IN_REQUEST"
      },
      {
        "index": 0,
        "imageName": "1713000000000-sample.jpg",
        "pHash": "e5c068607275d677",
        "reason": "ALREADY_EXISTS"
      }
    ]
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "records is required"
}
```

---

### 4.8 Classify Document

**Method:** `POST`  
**Endpoint:** `/ai/classify-document`  
**Content-Type:** `multipart/form-data`

**Description:**  
Classifies uploaded document image into the predicted document category.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| file | file | Yes | Document image |
| document_type | string | Yes | Document Type |
| document_sub_type | string | Yes | Document Sub Type |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/classify-document" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "file=@document.jpg;type=image/jpeg" \
  -F "document_type: kyc" \
  -F "document_sub_type: pan"
```

**Success Response**
```json
{
  "status": {
    "code": 200
  },
  "message": "Prediction completed successfully",
  "data": {
    "filename": "tmptucdowps.jpg",
    "document_type": "kyc",
    "document_sub_type": "adhar",
    "ocr_text": "MR3 GOVERNVENT OFINDIA a0yaia Vironika S 3tl/DOB: 25/10/1989 Gak / Female 5424 0116 2573 XATi",
    "ocr_lines": [
      "MR3",
      "GOVERNVENT OFINDIA",
      "a0yaia",
      "Vironika S",
      "3tl/DOB: 25/10/1989",
      "Gak / Female",
      "5424 0116 2573",
      "XATi"
    ],
    "validation": {
      "detected_aadhaar_number": "542401162573",
      "detected_vid": null,
      "is_aadhaar_card": "Yes",
      "document_type": "AADHAAR",
      "confidence_score": 100,
      "pattern_match": true,
      "keyword_match": true,
      "matched_fields": [
        "Male/Female",
        "DOB",
        "Valid Aadhaar Number"
      ],
      "reasoning": [
        "Valid Aadhaar number detected",
        "DOB found",
        "Gender keyword found",
        "3 supporting fields matched",
        "Aadhaar number validation satisfied"
      ]
    }
  }
}

```

---

### 4.9 Extract GC Details

**Method:** `POST`  
**Endpoint:** `/ai/extract-gc-details`  
**Content-Type:** `multipart/form-data`

**Description:**  
Extracts GC or consignment details from the uploaded GC image and forwards an optional model override to the python AI service.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| file | file | Yes | GC image file |
| model | string | No | Optional model name/version to forward to AI service |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/extract-gc-details" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "file=@gc-image.jpg;type=image/jpeg" \
  -F "model="
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 200
    },
    "message": "Extraction successful",
    "data": {
      "GSTIN": "27AAFCA3559A1ZZ",
      "State": "MAHARASHTRA",
      "Consignment_Note_No": "ACPUN252640429",
      "Vehicle_No": "RJ11 GD 4021"
    },
    "imagePath": "80/AI/GCExtraction/1713000000000-gc-image.jpg",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-gc-image.jpg"
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "Image file is required."
}
```

---

---

### 4.10 Optimize Route

**Method:** `POST`  
**Endpoint:** `/ai/route-optimize`  
**Content-Type:** `application/json`

**Description:**  
Proxies a route optimization request to the configured AI service. Accepts a start location, end location, and one or more intermediate stop coordinates, then returns an optimized stop order from the AI service.

**Request Body**
```json
{
  "start_location": {
    "lat": 28.6139,
    "lng": 77.2090
  },
  "end_location": {
    "lat": 19.0760,
    "lng": 72.8777
  },
  "locations": [
    {
      "lat": 26.9124,
      "lng": 75.7873
    },
    {
      "lat": 23.0225,
      "lng": 72.5714
    }
  ]
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| start_location | object | Yes | Starting coordinate |
| start_location.lat | number | Yes | Latitude (-90 to 90) |
| start_location.lng | number | Yes | Longitude (-180 to 180) |
| end_location | object | Yes | Ending coordinate |
| end_location.lat | number | Yes | Latitude (-90 to 90) |
| end_location.lng | number | Yes | Longitude (-180 to 180) |
| locations | array | Yes | One or more intermediate stop coordinates to optimize |
| locations[].lat | number | Yes | Latitude of the stop (-90 to 90) |
| locations[].lng | number | Yes | Longitude of the stop (-180 to 180) |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/route-optimize" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: application/json" \
  -d '{
    "start_location": {
      "lat": 28.6139,
      "lng": 77.2090
    },
    "end_location": {
      "lat": 19.0760,
      "lng": 72.8777
    },
    "locations": [
      { "lat": 26.9124, "lng": 75.7873 },
      { "lat": 23.0225, "lng": 72.5714 }
    ]
  }'
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "optimized_order": [1, 0],
    "optimized_locations": [
      { "lat": 26.9124, "lng": 75.7873 },
      { "lat": 23.0225, "lng": 72.5714 }
    ],
    "total_distance_km": 1420.5
  }
}
```

> **Note:** The response structure is forwarded directly from the AI service and may vary based on the configured AI backend version.

**Error Responses**
```json
{
  "status": "error",
  "message": "locations must be an array"
}
```
```json
{
  "status": "error",
  "message": "start_location.lat must be between -90 and 90"
}
```
```json
{
  "status": "error",
  "message": "locations must contain at least one item"
}
```

---

### 4.11 Bulk Save Voice Call Logs

**Method:** `POST`  
**Endpoint:** `/ai/bulk-save-voice-call-logs`  
**Content-Type:** `application/json`

**Description:**  
Bulk saves voice call log records pushed by the AI/telephony service. Each record must have a `callNumber` and `callVlogNumber`. Supports up to 1000 records per request. AI-enriched fields such as `summary`, `transcription`, and `sentiment` are stored alongside call metadata.

**Request Body**
```json
{
  "records": [
    {
      "callNumber": "9876543210",
      "callVlogNumber": "1234567890",
      "callStartTime": "2026-06-01T10:00:00.000Z",
      "callEndTime": "2026-06-01T10:02:31.000Z",
      "duration": "00:02:31",
      "callType": "OUTBOUND",
      "callCli": "9876543210",
      "callLeadId": "987654",
      "callServiceName": "Relocation",
      "callAgentName": "Agent One",
      "callAgentTerminal": "T1",
      "callAgentLoginId": "agent.one",
      "callEndTypeName": "Completed",
      "callTrunkNumber": "TRUNK-1",
      "callReadFlag": "Y",
      "callDni": "1800123456",
      "subDisposition": "Interested",
      "callConference": "N",
      "callPeerDisconnected": "N",
      "fixAgent": "N",
      "summary": "Customer asked for relocation quotation and requested a callback.",
      "transcription": "Hello, I need help with relocation pricing.",
      "sentiment": "Positive",
      "filename": "call-recording-1234567890.mp3",
      "remark": "Follow up in CRM",
      "sentiment_customer": "Positive",
      "sentiment_executive": "Neutral",
      "sop_filled_form": "Relocation Inquiry Form",
      "sop_survey_suggested": "Relocation Satisfaction Survey",
      "time_taken_answer": "00:00:15",
      "feedback": "Customer satisfied with the response.",
      "callback": "Y",
      "booking": "Y",
      "callNumber_id": "550e8400-e29b-41d4-a716-446655440000"
    }
  ]
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| records | array | Yes | Array of voice call log records. Maximum 1000 per request. |
| records[].callNumber | string | Yes | Caller mobile/phone number |
| records[].callVlogNumber | string | Yes | Unique call log identifier from the telephony system |
| records[].callStartTime | string (ISO) | No | Call start timestamp |
| records[].callEndTime | string (ISO) | No | Call end timestamp |
| records[].duration | string | No | Call duration (e.g. `00:02:31`) |
| records[].callType | string | No | Call type (e.g. `INBOUND`, `OUTBOUND`) |
| records[].callCli | string | No | CLI (caller line identification) number |
| records[].callLeadId | string | No | Associated lead ID |
| records[].callServiceName | string | No | Service name under which the call was handled |
| records[].callAgentName | string | No | Name of the handling agent |
| records[].callAgentTerminal | string | No | Agent terminal identifier |
| records[].callAgentLoginId | string | No | Agent login ID |
| records[].callEndTypeName | string | No | How the call ended (e.g. `Completed`, `Abandoned`) |
| records[].callTrunkNumber | string | No | Telephony trunk number |
| records[].callReadFlag | string | No | Whether the call log has been read (`Y` / `N`) |
| records[].callDni | string | No | Dynamic number insertion value |
| records[].subDisposition | string | No | Sub-disposition outcome of the call |
| records[].callConference | string | No | Whether the call was conferenced (`Y` / `N`) |
| records[].callPeerDisconnected | string | No | Whether peer disconnected first (`Y` / `N`) |
| records[].fixAgent | string | No | Whether call was fixed to an agent (`Y` / `N`) |
| records[].summary | string | No | AI-generated call summary |
| records[].transcription | string | No | AI-generated call transcription |
| records[].sentiment | string | No | Overall sentiment of the call (e.g. `Positive`, `Negative`, `Neutral`) |
| records[].filename | string | No | Call recording filename |
| records[].remark | string | No | Internal remark for the call log |
| records[].sentiment_customer | string | No | Sentiment detected for the customer side |
| records[].sentiment_executive | string | No | Sentiment detected for the agent/executive side |
| records[].sop_filled_form | string | No | Name of the SOP form filled during the call |
| records[].sop_survey_suggested | string | No | Survey suggested by SOP during the call |
| records[].time_taken_answer | string | No | Time taken to answer the call |
| records[].feedback | string | No | Agent or system feedback for the call |
| records[].callback | string | No | Whether a callback was requested (`Y` / `N`) |
| records[].booking | string | No | Whether a booking was created from this call (`Y` / `N`) |
| records[].callNumber_id | string | No | UUID reference to an existing call log record for updates |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/bulk-save-voice-call-logs" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: application/json" \
  -d '{
    "records": [
      {
        "callNumber": "9876543210",
        "callVlogNumber": "1234567890",
        "callStartTime": "2026-06-01T10:00:00.000Z",
        "callEndTime": "2026-06-01T10:02:31.000Z",
        "duration": "00:02:31",
        "callType": "OUTBOUND",
        "summary": "Customer asked for relocation quotation.",
        "transcription": "Hello, I need help with relocation pricing.",
        "sentiment": "Positive"
      }
    ]
  }'
```

**Success Response**
```json
{
  "status": {
    "code": 200
  },
  "message": "Voice call logs saved successfully",
  "data": {
    "receivedCount": 1,
    "insertedCount": 1
  }
}
```

**Error Responses**
```json
{
  "status": "error",
  "message": "records is required"
}
```
```json
{
  "status": "error",
  "message": "records must contain at least one item"
}
```
```json
{
  "status": "error",
  "message": "Maximum 1000 records are allowed per request"
}
```
```json
{
  "status": "error",
  "message": "records[0].callNumber is required"
}
```

---

### 4.12 Extract Contract Clauses

**Method:** `POST`  
**Endpoint:** `/ai/extract-contract-clauses`  
**Content-Type:** `multipart/form-data`

**Description:**  
Queues an asynchronous contract clause extraction job for the uploaded PDF file. The AI service processes the document in the background and delivers the result via a webhook callback to `/ai/extract-contract-clauses/callback`. The response contains a `job_id` that can be used to correlate the callback.

**Processing Flow**
1. Validate token and `company` header.
2. Validate that a file is uploaded.
3. Save the file to a temp path and upload to GCS.
4. Forward the file to the AI service — extraction is **asynchronous** (job is queued, not processed inline).
5. Save the API log with the returned `job_id`.
6. Return `job_id` and initial job status to the caller.
7. When extraction completes, AI service sends a `POST` to `/ai/extract-contract-clauses/callback` with the final result.

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| file | file | Yes | Contract PDF file to extract clauses from |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/ai/extract-contract-clauses" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: multipart/form-data" \
  -F "file=@contract.pdf;type=application/pdf"
```

**Success Response** *(job queued — extraction continues in background)*
```json
{
  "status": "success",
  "data": {
    "status": {
      "code": 200
    },
    "message": "Contract clause extraction job queued",
    "data": {
      "job_id": "contract_clauses_20260513115740_b938a617",
      "celery_task_id": "a7516a9e-5794-4cea-959a-d0495981bd83",
      "status": "pending",
      "phase": "queued",
      "filename": "contract.pdf",
      "return_excel": false
    },
    "imagePath": "80/AI/ContractClauses/1713000000000-contract.pdf",
    "imageUrl": "https://storage.googleapis.com/.../1713000000000-contract.pdf"
  }
}
```

**Error Responses**
```json
{
  "status": "error",
  "message": "Image file is required."
}
```

---

## 5. Location Utilities

**Common Headers**
```http
accept: application/json
Authorization: <token>
company: 80-logistic
apikey: <optional-api-key>
```

### 5.1 Get Location

**Method:** `POST`  
**Endpoint:** `/public/getLocation`  
**Content-Type:** `application/json`

**Description:**  
Fetches structured location details for a free-text address using the configured geocoding provider.

**Request Body**
```json
{
  "address": "Bandra Kurla Complex, Mumbai, Maharashtra"
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| address | string | Yes | Full address or search text to geocode |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/public/getLocation" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: application/json" \
  -d '{
    "address": "Bandra Kurla Complex, Mumbai, Maharashtra"
  }'
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Location",
    "data": {
      "formattedAddress": "Bandra Kurla Complex, Bandra East, Mumbai, Maharashtra, India",
      "location": {
        "lat": 19.0678,
        "lng": 72.8691
      },
      "city": "Mumbai",
      "district": "Mumbai Suburban",
      "state": "Maharashtra",
      "country": "India",
      "postalCode": "400051"
    }
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "Address body is missing"
}
```

---

### 5.2 Get Distance Between Locations

**Method:** `POST`  
**Endpoint:** `/public/getKilometer`  
**Content-Type:** `application/json`

**Description:**  
Calculates road distance and travel duration between origin and destination using the configured distance matrix provider.

**Request Body**
```json
{
  "origins": "Delhi",
  "destinations": "Jaipur",
  "mode": "driving"
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| origins | string | Yes | Origin address or coordinates |
| destinations | string | Yes | Destination address or coordinates |
| mode | string | Yes | Travel mode such as `driving`, `walking`, `bicycling`, or `transit` |

**Sample cURL**
```bash
curl -X POST "https://dev.loginetra.com/api/public/getKilometer" \
  -H "accept: application/json" \
  -H "Authorization: <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: application/json" \
  -d '{
    "origins": "Delhi",
    "destinations": "Jaipur",
    "mode": "driving"
  }'
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Location",
    "data": {
      "origin": "Delhi, India",
      "destination": "Jaipur, Rajasthan, India",
      "distance": {
        "text": "281 km",
        "value": 281000,
        "kilometers": 281
      },
      "duration": {
        "text": "5 hours 20 mins",
        "value": 19200
      }
    }
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "Address body is missing"
}
```

---

## 6. Contract Rate

### 6.1 Contract Rate API

**Method:** `POST`  
**Endpoint:** `/contract/contract-rate`  
**Content-Type:** `application/json`

**Headers**
```http
accept: application/json
apikey: <api-key>
Content-Type: application/json
```

**Description:**  
Returns applicable contract rates and NT contract rates based on request filters.  
The API identifies whether the request belongs to a customer or vendor context using the API key, checks active contract applicability for the given date, and returns matching rates. If no dedicated contract is found, the system checks the standard fallback contract.

**Processing Flow**
1. Validate `apikey` from request header.
2. Resolve request context from API key.
3. Validate `customerCode` or `vendorCode` based on context.
4. Resolve service and sub-service from input filters.
5. Search active non-standard contract for the given date.
6. If not found, search active standard contract.
7. If approved contract is found, return matching rates.
8. If contract is under review, return empty result set with status message.
9. Every request and response is logged.

**Request Body**
```json
{
    "customerCode": "CUST002",
    "serviceName": "Transportation",
    "subServiceName": "FTL Transportation",
    "fromGeoName": "Infosys Technologies Ltd - Delhi - New Delhi - 110001",
    "toGeoName": "Infosys Technologies Ltd - Haryana - Gurgaon - 122004",
    "date": "2026-05-26",
    "weight": 0.4,
    "weightUom": "TON",
    "volume": 0.001,
    "volumeUom": "CFT",
    "distance": 0,
    "distanceUom": "KM"
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| customerCode | string | Conditional | Required when request context is customer (customerCode or customerName/code mapping as per API key context). |
| vendorCode | string | Conditional | Required when request context is vendor. |
| serviceName | string | Yes | Service name to resolve contract service. |
| subServiceName | string | No | Sub-service name under the selected service. |
| fromGeoName | string | No | Source geo name for lane matching. |
| toGeoName | string | No | Destination geo name for lane matching. |
| date | string (YYYY-MM-DD) | Yes | Contract applicability date. |
| weight | number | No | Shipment weight value used in rate evaluation. |
| weightUom | string | No | Weight unit (for example: KG, TON). |
| volume | number | No | Shipment volume value used in rate evaluation. |
| volumeUom | string | No | Volume unit (for example: CFT, CBM). |
| distance | number | No | Input distance value for slab/rule calculations. |
| distanceUom | string | No | Distance unit (for example: KM, MI). |

**Sample cURL**
```bash
curl -X 'POST' \
  'http://dev.loginetra.com/api/public/contract-rate' \
  -H 'accept: application/json' \
  -H 'apikey: 1234' \
  -H 'Content-Type: application/json' \
  -d '{
    "customerCode": "CUST002",
    "serviceName": "Transportation",
    "subServiceName": "FTL Transportation",
    "fromGeoName": "Infosys Technologies Ltd - Delhi - New Delhi - 110001",
    "toGeoName": "Infosys Technologies Ltd - Haryana - Gurgaon - 122004",
    "date": "2026-05-26",
    "weight": 0.4,
    "weightUom": "TON",
    "volume": 0.001,
    "volumeUom": "CFT",
    "distance": 0,
    "distanceUom": "KM"
}'
```

**Success Response**
```json
{
  "status": "success",
  "message": "Contract rate(s) found.",
  "data": {
    "contractRates": [
      {
        "id": "77b789f8-f9ec-4853-b5de-7a04ef24ca6c",
        "contractId": "5d75599f-7f7a-41b0-813e-fbdb27b56921",
        "geoType": "City",
        "fromGeoName": "New Delhi",
        "fromDeliveryZone": "Normal",
        "toGeoName": "Gurgaon",
        "toDeliveryZone": "Normal",
        "km": 200,
        "transitUom": "HR",
        "transitTime": 30,
        "materialTypeId": "b58af055-cdbf-4c05-9393-cbcbc65c066a",
        "vehicleTypeId": null,
        "serviceId": "0b2158e2-a131-4867-a0f6-5cf14982ccb4",
        "subServiceId": "b68bc442-e984-4259-bd37-348b55c18d0d",
        "freightRate": 200,
        "rateBasisCode": "PerWeight",
        "rateBasisUom": "KG",
        "startDate": "2026-03-02 18:30:00",
        "endDate": "2026-05-30 18:30:00",
        "chargeTypeId": null,
        "versionId": null,
        "incrementRate": 400,
        "baseValue": 200,
        "baseUom": null,
        "materialType": {
          "nameCode": "Washing Machine (MAT003)"
        },
        "vehicleType": null,
        "service": {
          "nameCode": "Transportation (SRV013)"
        },
        "subService": {
          "name": "FTL Transportation (ITEM007)"
        },
        "chargeType": null,
        "includingChargeType": [
          {
            "chargeType": {
              "nameCode": "Ergonomic Office Chair (ITEM003)"
            }
          }
        ],
        "contract": {
          "contractName": "Yearly",
          "contractCode": "CONTRACT003"
        },
        "amount": 80000,
        "formulaId": null,
        "formulaText": null,
        "formulaApplied": false,
        "formulaVariables": {
          "rate": 200,
          "freightRate": 200,
          "quantity": 0,
          "qty": 0,
          "weight": 400,
          "totalWeight": 400,
          "volume": 0.001,
          "totalVolume": 0.001,
          "volumetricWeight": 0,
          "totalVolumetricWeight": 0,
          "chargeableWeight": 0,
          "distance": 0,
          "km": 200,
          "baseValue": 200,
          "incrementRate": 400,
          "rateBasisUom": "KG",
          "inputRateBasisUom": "TON",
          "transitTime": 30,
          "vehicleTypeId": 0,
          "startDate": 1772476200000,
          "endDate": 1780165800000,
          "chargeTypeId": 0,
          "versionId": 0,
          "baseUom": 0,
          "vehicleType": 0,
          "chargeType": 0,
          "inputUom": "TON",
          "convertedRateBasisUom": "KG"
        }
      }
    ],
    "contractNTRates": [],
    "contextType": "customer"
  }
}
```

**Under Review Response**
```json
{
  "status": "success",
  "data": {
    "message": "Contract is under review",
    "contextType": "customer",
    "data": {
      "contractRates": [],
      "contractNTRates": []
    }
  }
}
```

**Fallback Under Review Response**
```json
{
  "status": "success",
  "data": {
    "message": "Standard Contract is under review",
    "contextType": "vendor",
    "data": {
      "contractRates": [],
      "contractNTRates": []
    }
  }
}
```

**Error Response**
```json
{
  "status": "error",
  "message": "No contract found"
}
```

---

## 7. Standard API

> **Note:** Standard API accepts real human-readable values (names, codes) instead of database IDs. The backend resolves all IDs internally. Authentication is via Bearer token and `company` header.

**Common Headers**
```http
accept: application/json
Authorization: 
company: 
Content-Type: application/json
```

### 7.1 Add Booking (Standard API)

**Method:** `POST`  
**Endpoint:** `/standardApi/addBooking`  
**Content-Type:** `application/json` | `multipart/form-data`  

**Description:**  
Creates one or more new Booking Requests in the Transport Management System (TMS) using standard business identifiers (Billing Party Code, Consignor/Consignee Codes/Names, Service Names, Vehicle Types, and optional branch overrides).

#### Key Capabilities & System Logic
- **Direct `Confirmed` Status**: Standard API bookings are automatically created in **`Confirmed`** status (`brStatusId` mapped to `Confirmed`, `submit: true`, `confirmAt: new Date()`, Order Tracking status: `Confirmed`). No intermediate draft or manual approval step is required.
- **Single or Batch (Array) Creation**: Accepts either a single JSON booking object `{ ... }` or an array of booking objects `[ { ... }, { ... } ]` to create multiple bookings atomically in a single database transaction.
- **External Booking Order Mapping (`gboNo`)**: External ERPs or client systems can pass their own reference order number in `gboNo` (Global Booking Order Number), which is automatically assigned as the system `bookingNo`. If omitted, the system generates a unique `BRxxxxxx` number.
- **Automatic Customer Resolution**: Pass `billingPartyCode` (or `billingParty`). The system automatically validates and resolves the mapped Customer (`customerId`, `customerCode`, `customerName`).
- **Dynamic Service & Sub-Services**:
  - `transportServiceName` defaults to `"Transportation"`, but can be dynamically specified (e.g. `"Express"`, `"Relocation"`).
  - `subServiceNames` defaults to `["FTL Transportation"]`, but accepts an array of strings or a single string (e.g. `["FTL Transportation"]`, `["PTL Transportation"]`).
- **Risk Cover Normalization**: Accepts `"O"` or `"Carrier"` for Carrier risk, and `"C"` or `"Customer"` for Customer risk. Defaults to `"Customer"`.
- **Cargo Weight Handling**: Accepts `loadWeight` or `weight`. Automatically normalized to `loadWeightUom = "KG"` and synchronized with `totalWeight`.
- **Automated Routing & Branch Assignment**:
  - **Serving (Origin / Pickup) Branch**: Automatically determined from the Consignor's City location.
  - **Delivery (Destination / Drop) Branch**: Automatically determined from the Consignee's City location.
  - **Booking (Commercial) Branch**: Defaults to the Serving Branch.
  - *All branches can be explicitly overridden by passing branch codes or names.*
- **Automated Transit Lane & EDD**:
  - Links the appropriate active Service Network / Lane between origin and destination.
  - Calculates Expected Delivery Date (EDD) from network route transit hours if `edd` is not explicitly provided.
- **Automatic Contract Rates & Jobs**:
  - Automatically queries active customer contracts and attaches contracted rates to the booking.
  - Automatically initializes and links job master data (`copyJobMasterDataToBookingJobs`).
  - Initializes Order Tracking with `Confirmed` status.
- **Document & Attachment Support**: Supports `multipart/form-data` uploads with files passed in `files`, document metadata in `filesMeta`, and payload in `data`.

---

#### Authentication & Headers

| Header | Value | Required | Description |
|---|---|---|---|
| `Authorization` | `Bearer <token>` | Conditional | JWT Bearer authentication token (required if `x-api-key` is not used). |
| `x-api-key` | `<apiKey>` | Conditional | Standard API key (can also be passed as query param `?apiKey=...`). |
| `company` | `<companyCode>` | Yes | Tenant company identifier (e.g. `80-logistic` or Company UUID). |
| `branch` | `<branchCode>` | No | Optional default branch identifier override. |
| `Content-Type` | `application/json` \| `multipart/form-data` | Yes | Request payload format. |
| `accept` | `application/json` | Yes | Expected response format. |

---

#### Request Examples

##### 1. Minimal Request (Single Booking)
> Quick-start payload using automated branch routing and system defaults.

```json
{
  "billingPartyCode": "BP001",
  "consignorCode": "SHIP009",
  "consigneeCode": "SHIP006",
  "riskCoverName": "Carrier",
  "pickupDateTime": "2026-09-20T10:00:00.000Z",
  "rdd": "2026-09-23T18:00:00.000Z"
}
```

##### 2. Comprehensive Request (Single Booking with Full Details & `gboNo`)
> Full payload specifying external booking order number (`gboNo`), vehicle requirements, weights, customer PO reference, and explicit branch overrides.

```json
{
  "gboNo": "EXT-ORD-2026-00891",
  "billingPartyCode": "BP001",
  "consignorCode": "SHIP009",
  "consignorName": "Apex Freight - Gurgaon Warehouse",
  "consigneeCode": "SHIP006",
  "consigneeName": "Apex Freight - Mumbai Central Hub",
  "customerPRRef": "PO-2026-98741",
  "transportServiceName": "Transportation",
  "subServiceNames": [
    "FTL Transportation"
  ],
  "vehicleTypeName": "32 FT SXL",
  "riskCoverName": "Carrier",
  "riskCoverAmount": 500000.00,
  "loadWeight": 12500,
  "loadWeightUom": "KG",
  "totalPackages": 150,
  "pickupDateTime": "2026-09-20T10:00:00.000Z",
  "rdd": "2026-09-23T18:00:00.000Z",
  "edd": "2026-09-22T14:00:00.000Z",
  "servingBranchCode": "GGN",
  "deliveryBranchCode": "BOM",
  "bookingBranchCode": "GGN",
  "serviceNetworkName": "Delhi-Mumbai Express",
  "dropByConsignor": false,
  "pickupByConsignee": false,
  "remarks": "Priority medical equipment. Temperature sensitive."
}
```

##### 3. Batch / Bulk Request (Multiple Bookings in One Request)
> Send a JSON array to create multiple bookings in a single atomic transaction.

```json
[
  {
    "gboNo": "EXT-ORD-2026-00901",
    "billingPartyCode": "BP001",
    "consignorCode": "SHIP009",
    "consigneeCode": "SHIP006",
    "vehicleTypeName": "32 FT SXL",
    "loadWeight": 9500,
    "pickupDateTime": "2026-09-21T08:00:00.000Z",
    "rdd": "2026-09-24T18:00:00.000Z"
  },
  {
    "gboNo": "EXT-ORD-2026-00902",
    "billingPartyCode": "BP001",
    "consignorCode": "SHIP012",
    "consigneeCode": "SHIP018",
    "vehicleTypeName": "14T Container",
    "loadWeight": 6200,
    "pickupDateTime": "2026-09-21T10:30:00.000Z",
    "rdd": "2026-09-25T12:00:00.000Z"
  }
]
```

---

#### Request Parameters Reference

##### 1. Identification & Parties

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `billingPartyCode` | string | Yes | — | Registered Billing Party Code. Customer is automatically resolved internally. Also accepts `billingParty`. |
| `gboNo` | string | No | Auto `BRxxxxxx` | External Booking Order Number from client ERP. Mapped directly as `bookingNo`. |
| `customerPRRef` | string | No | `null` | Customer Purchase Order (PO) or Reference Number (e.g. `"PO-2026-98741"`). |
| `consignorCode` | string | Conditional | — | Consignor (Origin Shipper / Pickup Location) code mapped to customer. Provide either `consignorCode` or `consignorName`. |
| `consignorName` | string | Conditional | — | Consignor name. Alternative to `consignorCode`. |
| `consigneeCode` | string | Conditional | — | Consignee (Destination Receiver / Drop Location) code mapped to customer. Provide either `consigneeCode` or `consigneeName`. |
| `consigneeName` | string | Conditional | — | Consignee name. Alternative to `consigneeCode`. |

##### 2. Transport Services & Risk Cover

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `transportServiceName` | string | No | `"Transportation"` | Primary transport service name. Also accepts `serviceName`, `service`, `transportServiceType`. |
| `subServiceNames` | array \| string | No | `["FTL Transportation"]` | Sub-service name(s). Accepts array of strings or single string. Also accepts `subServiceName`, `subService`. |
| `riskCoverName` | string | No | `"Customer"` | Risk coverage type: `"O"` or `"Carrier"` for Carrier, `"C"` or `"Customer"` for Customer. Also accepts `riskCover`. |
| `riskCoverAmount` | number | No | `null` | Declared cargo value covered under risk insurance (e.g. `500000`). |

##### 3. Dates & Delivery Schedule

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `pickupDateTime` | string (ISO 8601) | Yes | — | **Pickup Date & Time** (e.g. `"2026-09-20T10:00:00.000Z"`). Must not be earlier than booking creation date. |
| `rdd` | string (ISO 8601) | Yes | — | **Requested Delivery Date** by customer. Must be on or after Expected Delivery Date (EDD). |
| `edd` | string (ISO 8601) | No | Auto-calculated | **Expected Delivery Date**. Automatically calculated from network route transit hours if omitted. |

##### 4. Cargo Metrics & Vehicle Requirements

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `loadWeight` | number | No | `null` | Consignment weight (e.g. `12500`). Also accepts `weight`. Automatically sets `totalWeight`. |
| `loadWeightUom` | string | No | `"KG"` | Weight Unit of Measurement. Automatically enforced to `"KG"`. |
| `totalPackages` | integer | No | `null` | Total package count. |
| `totalVolume` | number | No | `null` | Total consignment volume. |
| `vehicleTypeName` | string | No | `null` | Vehicle Type Requirement (e.g. `"32 FT SXL"`, `"14T Container"`). Also accepts `vehicleType`. |

##### 5. Branch Routing & Network Overrides (Optional)

> [!NOTE]
> External integrations do not need to provide branch details. Origin and destination branches are automatically determined using city mappings of Consignor and Consignee. Use these fields only for explicit operational overrides.

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `servingBranchCode` | string | No | Auto-resolved | Origin / Pickup branch code (resolved from Consignor city). |
| `servingBranchName` | string | No | Auto-resolved | Origin / Pickup branch name. Alternative to `servingBranchCode`. |
| `deliveryBranchCode` | string | No | Auto-resolved | Destination / Delivery branch code (resolved from Consignee city). |
| `deliveryBranchName` | string | No | Auto-resolved | Destination / Delivery branch name. Alternative to `deliveryBranchCode`. |
| `bookingBranchCode` | string | No | Serving Branch | Commercial booking branch code (defaults to Serving Branch). |
| `bookingBranchName` | string | No | Serving Branch | Commercial booking branch name. Alternative to `bookingBranchCode`. |
| `serviceNetworkName` | string | No | Auto-resolved | Service Network / Lane name (e.g. `"Delhi-Mumbai Express"`). |

##### 6. Operational Flags & Handling

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `remarks` | string | No | `null` | Special handling or delivery remarks. |
| `isHazordous` | boolean | No | `false` | Set to `true` for hazardous cargo. |
| `needPickup` | boolean | No | `false` | Set to `true` if door-pickup is required. |
| `dropByConsignor` | boolean | No | `false` | Set to `true` if consignor self-drops cargo at origin branch. |
| `pickupByConsignee` | boolean | No | `false` | Set to `true` if consignee self-collects cargo from destination branch. |

---

#### Sample cURL Commands

##### Standard JSON Request
```bash
curl -X POST "https://dev.loginetra.com/api/standardApi/addBooking" \
  -H "accept: application/json" \
  -H "Authorization: Bearer <token>" \
  -H "company: 80-logistic" \
  -H "Content-Type: application/json" \
  -d '{
    "gboNo": "EXT-ORD-2026-00891",
    "billingPartyCode": "BP001",
    "consignorCode": "SHIP009",
    "consigneeCode": "SHIP006",
    "transportServiceName": "Transportation",
    "subServiceNames": ["FTL Transportation"],
    "vehicleTypeName": "32 FT SXL",
    "riskCoverName": "Carrier",
    "loadWeight": 12500,
    "pickupDateTime": "2026-09-20T10:00:00.000Z",
    "rdd": "2026-09-23T18:00:00.000Z",
    "customerPRRef": "PO-2026-98741"
  }'
```

##### API Key Authentication Variant
```bash
curl -X POST "https://dev.loginetra.com/api/standardApi/addBooking" \
  -H "accept: application/json" \
  -H "x-api-key: <your-api-key>" \
  -H "company: 80-logistic" \
  -H "Content-Type: application/json" \
  -d '{
    "billingPartyCode": "BP001",
    "consignorCode": "SHIP009",
    "consigneeCode": "SHIP006",
    "pickupDateTime": "2026-09-20T10:00:00.000Z",
    "rdd": "2026-09-23T18:00:00.000Z"
  }'
```

##### Multipart / Form-Data (With Attachments)
```bash
curl -X POST "https://dev.loginetra.com/api/standardApi/addBooking" \
  -H "Authorization: Bearer <token>" \
  -H "company: 80-logistic" \
  -F 'data={"billingPartyCode":"BP001","consignorCode":"SHIP009","consigneeCode":"SHIP006","pickupDateTime":"2026-09-20T10:00:00.000Z","rdd":"2026-09-23T18:00:00.000Z"}' \
  -F 'filesMeta=[{"documentType":"POD","docNumber":"DOC-9874"}]' \
  -F 'files=@/path/to/invoice.pdf'
```

---

#### Response Examples

##### Single Booking Success Response (`200 OK`)
```json
{
  "status": "success",
  "data": {
    "message": "Booking created successfully",
    "data": {
      "id": "7b8f9e21-41d3-4a65-b1a9-9c7a23ef4512",
      "bookingNo": "EXT-ORD-2026-00891",
      "customerPRRef": "PO-2026-98741",
      "customerName": "Apex Freight Solutions Pvt. Ltd.",
      "consignorName": "Apex Freight - Gurgaon Warehouse",
      "consigneeName": "Apex Freight - Mumbai Central Hub",
      "transportServiceName": "Transportation",
      "subServices": [
        "FTL Transportation"
      ],
      "vehicleType": "32 FT SXL",
      "servingBranch": "Gurgaon",
      "deliveryBranch": "Mumbai",
      "bookingBranch": "Gurgaon",
      "pickupDateTime": "2026-09-20T10:00:00.000Z",
      "rdd": "2026-09-23T18:00:00.000Z",
      "edd": "2026-09-22T14:00:00.000Z",
      "status": "Confirmed",
      "submit": true
    }
  }
}
```

##### Batch Booking Success Response (`200 OK`)
```json
{
  "status": "success",
  "data": {
    "message": "Booking created successfully",
    "data": [
      {
        "id": "7b8f9e21-41d3-4a65-b1a9-9c7a23ef4512",
        "bookingNo": "EXT-ORD-2026-00901",
        "status": "Confirmed",
        "servingBranch": "Gurgaon",
        "deliveryBranch": "Mumbai"
      },
      {
        "id": "a34c1b92-89e4-4d22-9012-3f890e712a34",
        "bookingNo": "EXT-ORD-2026-00902",
        "status": "Confirmed",
        "servingBranch": "Delhi",
        "deliveryBranch": "Bangalore"
      }
    ]
  }
}
```

##### Validation Error Response (`400 Bad Request`)
```json
{
  "status": "error",
  "message": "Pickup Date cannot be before Booking Request Date.; Consignor 'SHIP009' is not mapped to Customer."
}
```

##### Entity Not Found Response (`404 Not Found`)
```json
{
  "status": "error",
  "message": "Billing Party 'BP999' not found."
}
```

##### Date Sequence Conflict (`400 Bad Request`)
```json
{
  "status": "error",
  "message": "RDD cannot be before Expected Delivery Date (EDD)."
}
```

---

### 7.2 Add GC (Standard)

**Method:** `POST`  
**Endpoint:** `/standardApi/addGC`  
**Content-Type:** `application/json`

**Description:**  
Creates a new GC (Goods Consignment) using human-readable values. The API resolves all IDs internally. If `bookingId` is not provided, a booking is auto-created from the GC data.

**Processing Flow**
1. Validate token and `company` header.
2. Validate required fields.
3. Resolve Customer, Consignor, Consignee from names/codes.
4. Resolve Transport Service and Sub Services (optional).
5. Resolve Risk Cover (optional).
6. Resolve GC Type from `gcTypeName`.
7. Resolve Branches from branch codes.
8. Generate GC number, set status.
9. Auto-create booking if `bookingId` not provided.
10. Create GC with all resolved IDs and CN tracking.

**Request Body**
```json
{
  "customerCode": "CUST001",
  "customerName": "Skyline Aviation Services",
  "consignorCode": "SHIP009",
  "consignorName": "Infosys Technologies Ltd - Haryana - Gurugram - 122004",
  "consigneeCode": "SHIP006",
  "consigneeName": "Infosys Technologies Ltd - Delhi - New Delhi - 110001",
  "transportServiceName": "Transportation",
  "subServiceNames": [
    "FTL Transportation (ITEM007)",
    "PTL Transportation (ITEM006)"
  ],
  "riskCoverName": "Customer",
  "gcTypeName": "HHG",
  "bookingBranchCode": "BR-001",
  "servingBranchCode": "BR-002",
  "deliveryBranchCode": "BR-003",
  "bookingId": "optional-existing-booking-uuid",
  "rdd": "2025-05-01T00:00:00Z",
  "edd": "2025-05-03T00:00:00Z",
  "pickupDateTime": "2025-04-20T08:00:00Z",
  "remarks": "Handle with care",
  "isHazordous": false,
  "needPickup": false,
  "pickupByConsignee": false,
  "submit": true,
  "totalPackages": 10,
  "totalWeight": 500.5,
  "totalVolume": 20.0,
  "riskCoverAmount": 100000
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| customerCode | string | Conditional | customerCode OR customerName — at least one required |
| customerName | string | Conditional | customerCode OR customerName — at least one required |
| consignorCode | string | Conditional | consignorCode OR consignorName — at least one required |
| consignorName | string | Conditional | consignorCode OR consignorName — at least one required |
| consigneeCode | string | Conditional | consigneeCode OR consigneeName — at least one required |
| consigneeName | string | Conditional | consigneeCode OR consigneeName — at least one required |
| gcTypeName | string | Yes | GC type name as in general codes |
| transportServiceName | string | No | Transport service name (optional) |
| subServiceNames | array | No | Array of sub-service names (optional) |
| riskCoverName | string | No | Risk cover name (optional) |
| bookingBranchName | string | Yes | Booking branch code |
| servingBranchName | string | Yes | Origin/serving branch code |
| deliveryBranchName | string | Yes | Destination/delivery branch code |
| bookingId | string | No | Existing booking ID — if not provided, booking is auto-created |
| rdd | string | Yes | Required delivery date (ISO format) |
| edd | string | No | Expected delivery date (ISO format) |
| pickupDateTime | string | Yes | Pickup date and time (ISO format) |
| remarks | string | No | Additional remarks |
| pickupByConsignee | boolean | No | Whether consignee picks up |
| submit | boolean | No | true = SUBMITTED, false = DRAFT |
| totalPackages | integer | No | Total number of packages |
| totalWeight | number | No | Total weight |
| totalVolume | number | No | Total volume |
| riskCoverAmount | number | No | Risk cover amount |

**Sample cURL**
```bash
curl -X 'POST' \
  'http://dev.loginetra.com/api/standardApi/addGC' \
  -H 'accept: application/json' \
  -H 'Authorization: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbkRhdGEiOnsiaWQiOiJmNDYwNDI5Mi05NmVmLTQ1OGYtOGE0Ny0wZDNlNmY5MDE2ZDYiLCJuYW1lIjoiSU5OT0xBQlMgVEVDSCBTT0xVVElPTlMgUFJJVkFURSBMSU1JVEVEIiwiZW1haWwiOiJha3NoaXRAZ21haWwuY29tIiwidXNlcklkIjoiSW5ub2xhYnMxNyIsImlzQWRtaW4iOnRydWUsImlzU3VwZXJBZG1pbiI6ZmFsc2UsIm1vYmlsZSI6IjYzOTczMDM5NDciLCJyb2xlIjoiQURNSU4iLCJjbGllbnRJZCI6MTAyNH0sInBsYXRmb3JtIjoiV0VCIiwibG9naW5Tb3VyY2UiOiJXRUIiLCJzZXNzaW9uSXNzdWVkQXQiOiIyMDI2LTA2LTAzVDEyOjMzOjUyLjYzMVoiLCJpYXQiOjE3ODA0OTAwMzIsImV4cCI6MTc4MDY2MjgzMn0.-fBXQ0VZU2sD3rjkLbkqUmTFMNDJOUWXTncPfvLX-UI' \
  -H 'Content-Type: application/json' \
  -d '{
  "customerCode": "CUST002",
  "customerName": "Infosys Technologies Ltd",
  "consignorName": "Infosys Technologies Ltd - Delhi - New Delhi - 110001",
  "consigneeName": "Infosys Technologies Ltd - Haryana - Gurgaon - 122004",
  "transportServiceName": "Transportation",
  "subServiceNames": [
    "PTL Transportation (ITEM006)"
  ],
  "riskCoverName": "Customer",
  "gcTypeName": "HHG",
  "bookingBranchName": "Gurgaon",
  "servingBranchName": "Gurgaon",
  "deliveryBranchName": "Delhi - Delhi - New Delhi - 110001",
  "rdd": "2025-05-01T18:30:00.000Z",
  "edd": "2025-05-03T18:30:00.000Z",
  "pickupDateTime": "2025-04-20T18:30:00.000Z",
  "remarks": "Handle with care",
  "pickupByConsignee": false,
  "submit": true,
  "totalPackages": 10,
  "totalWeight": 500.5,
  "serviceNetworkId":"eccf65e2-6723-4392-8588-bb03e29b2a26",
  "totalVolume": 20,
  "riskCoverAmount": 100000
}'
```

**Success Response**
```json
{
  "status": "success",
  "message": "GC created successfully",
  "data": {
    "id": "dfe04eb1-88a8-41b6-aaee-94949993df00",
    "gcNumber": "CN030210T",
    "gcDate": "2026-06-03 12:45:33",
    "gcType": "HHG",
    "gcStatusId": "c76d6e8e-ba0e-4df7-b8d1-c1f112ff7cbf",
    "transportServiceTypeId": "0b2158e2-a131-4867-a0f6-5cf14982ccb4",
    "cnType": "Commercial",
    "vehicleTypeId": null,
    "customerId": "05cd9077-bb11-4a20-a978-5ae642d32132",
    "customerName": "Infosys Technologies Ltd",
    "customerCode": "CUST002",
    "consignorId": "199257c6-c944-4e80-96d1-edcce8404a58",
    "consignorName": "Infosys Technologies Ltd - Delhi - New Delhi - 110001",
    "consignorCode": "SHIP006",
    "consignorMobile": "6397304947",
    "consignorEmail": "akshit@gmail.com",
    "consignorAddress": "KLM Solutions Sector 25",
    "consigneeId": "3b98dee7-e32b-4821-be6a-f760c6bace56",
    "consigneeName": "Infosys Technologies Ltd - Haryana - Gurgaon - 122004",
    "consigneeCode": "SHIP009",
    "consigneeMobile": "8900325576",
    "consigneeEmail": "manishgupta@dgfc.com",
    "consigneeAddress": "123 Main Street",
    "rdd": "2025-05-01 18:30:00",
    "edd": "2025-05-03 18:30:00",
    "pickupDateTime": "2025-04-20 18:30:00",
    "serviceNetworkId": "eccf65e2-6723-4392-8588-bb03e29b2a26",
    "riskCoverId": "864096cd-6360-447a-ae21-067735a242cd",
    "riskCoverAmount": 100000,
    "remarks": "Handle with care",
    "bookingBranchId": "13706e85-3ac2-473a-a4a0-d62534cf0fe4",
    "customerContractId": null,
    "servingBranchId": "13706e85-3ac2-473a-a4a0-d62534cf0fe4",
    "deliveryBranchId": "55305339-9394-424c-9e20-7f24416ffd27",
    "parentGcId": null,
    "totalPackages": 10,
    "totalWeight": 500.5,
    "loadWeight": null,
    "loadWeightUom": null,
    "totalVolume": 20,
    "totalDistance": null,
    "clientId": 1024,
    "createdByRole": "Client Admin",
    "createdById": "f4604292-96ef-458f-8a47-0d3e6f9016d6",
    "createdBy": "INNOLABS TECH SOLUTIONS PRIVATE LIMITED",
    "createdAt": "2026-06-03 12:45:33",
    "updateBy": null,
    "updateAt": null,
    "confirmById": null,
    "confirmBy": null,
    "confirmAt": null,
    "companyId": "2c166e08-1530-4cdb-9550-eb0676693b08",
    "bookingId": "9b2d845d-5085-4418-932f-cc89be047f7b",
    "submit": true,
    "pickupByConsignee": false,
    "dropByConsignor": false
  }
}
```

**Error Responses**
```json
{
  "status": "error",
  "message": "Missing required fields."
}
```
```json
{
  "status": "error",
  "message": "GC type 'Commercial' not found."
}
```
```json
{
  "status": "error",
  "message": "Delivery branch 'BR-003' not found."
}
```

---

### 7.3 Allocate Trip (Standard)

**Method:** `POST`  
**Endpoint:** `/standardApi/allocateTrip`  
**Content-Type:** `application/json`

**Description:**  
Allocates selected Booking Jobs to create a Trip using human-readable values. The API resolves vehicle type, route, and jobs internally from the database.

**Processing Flow**
1. Validate token and `company` header.
2. Validate required fields.
3. Resolve Vehicle Type from `vehicleTypeName`.
4. Resolve Route from `routeName`.
5. Resolve Jobs from `jobNames` array — validates all job names exist.
6. Calculate total transit hours, weight, and volume from resolved jobs.
7. Generate trip number.
8. Create trip with resolved IDs.
9. Attach jobs to trip and update their status to `Allocated`.

**Request Body**
```json
{
  "vehicleTypeName": "Truck",
  "jobNames": [
    "JOB-001",
    "JOB-002"
  ],
  "source": "Delhi",
  "via": ["Jaipur"],
  "destination": "Mumbai",
  "transportMode": "Road",
  "legBehavior": ["Pickup", "Delivery"],
  "startDate": "2025-04-20T08:00:00Z",
  "routeName": "Delhi-Mumbai Express",
  "routeKm": 1400
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| vehicleTypeName | string | Yes | Vehicle type name as in master |
| jobNames | array | No | Array of job names to allocate |
| source | string | Yes | Trip source location |
| via | array | No | List of via points |
| loadStatus| String | Yes | Empty or Loaded |
| destination | string | Yes | Trip destination location |
| transportMode | string | Yes | Transport mode (default: Road) |
| legBehavior | array | No | Leg behavior array (e.g., ["Pickup", "Delivery"]) |
| startDate | string | Yes | Trip start date and time (ISO format) |
| routeName | string | Yes | Route name as in master |
| routeKm | number | Yes | Route distance in KM |

**Sample cURL**
```bash
curl -X 'POST' \
  'http://dev.loginetra.com/api/standardApi/allocateTrip' \
  -H 'accept: application/json' \
  -H 'Authorization: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbkRhdGEiOnsiaWQiOiJmNDYwNDI5Mi05NmVmLTQ1OGYtOGE0Ny0wZDNlNmY5MDE2ZDYiLCJuYW1lIjoiSU5OT0xBQlMgVEVDSCBTT0xVVElPTlMgUFJJVkFURSBMSU1JVEVEIiwiZW1haWwiOiJha3NoaXRAZ21haWwuY29tIiwidXNlcklkIjoiSW5ub2xhYnMxNyIsImlzQWRtaW4iOnRydWUsImlzU3VwZXJBZG1pbiI6ZmFsc2UsIm1vYmlsZSI6IjYzOTczMDM5NDciLCJyb2xlIjoiQURNSU4iLCJjbGllbnRJZCI6MTAyNH0sInBsYXRmb3JtIjoiV0VCIiwibG9naW5Tb3VyY2UiOiJXRUIiLCJzZXNzaW9uSXNzdWVkQXQiOiIyMDI2LTA2LTAzVDEyOjAxOjM2LjI3N1oiLCJpYXQiOjE3ODA0ODgwOTYsImV4cCI6MTc4MDY2MDg5Nn0.d3rfPp1da-ANSROLqVSwn2gC5ChftsybE75_qbVUfx8' \
  -H 'company: 2c166e08-1530-4cdb-9550-eb0676693b08' \
  -H 'role: 5adff50c-48ae-4181-ad17-2b1ad0fbece6' \
  -H 'branch: 13706e85-3ac2-473a-a4a0-d62534cf0fe4' \
  -H 'Content-Type: application/json' \
  -d '{
  "vehicleTypeName": "14T Container",
  "source": "Delhi",
  "destination": "Mumbai",
  "transportMode": "Road",
  "ownershipType": "Own",
  "loadStatus": "EMPTY",
  "vehicleNumber": "HR55X8888",
  "driverMobile": "9569514306",
  "startDate": "2026-08-20 08:00:00",
  "routeName": "Lucknow to Gurgaon – Road",
  "routeKm": 1400
}'
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "Trip allocated successfully",
    "trip": {
      "id": "trip-uuid",
      "tripNumber": "TRIP-00001",
      "source": "Delhi",
      "via": "Jaipur",
      "destination": "Mumbai",
      "mode": "Road",
      "legBehavior": "Pickup,Delivery",
      "startDate": "2025-04-20T08:00:00.000Z",
      "endDate": "2025-04-21T08:00:00.000Z",
      "totalWeight": 500.5,
      "totalVolume": 20.0,
      "routeName": "Delhi-Mumbai Express",
      "routeKm": 1400
    },
    "assignedJobs": 2
  }
}
```

**Error Responses**
```json
{
  "status": "error",
  "message": "Missing required fields."
}
```
```json
{
  "status": "error",
  "message": "Vehicle type 'Truck' not found."
}
```
```json
{
  "status": "error",
  "message": "Route 'Delhi-Mumbai Express' not found."
}
```
```json
{
  "status": "error",
  "message": "Jobs not found: JOB-003"
}
```

---

### 7.4 Add Ship Point (Standard API)

**Method:** `POST`  
**Endpoint:** `/standardApi/addShipPoint`  
**Content-Type:** `application/json`

**Description:**  
Creates a new Ship Point (Branch, Hub, or Consignor-Consignee) in the Transport Management System (TMS). Resolves type, state, city, postal code, customer, and branch internally from the database without requiring database UUIDs. Supports both `Branch` and `Consignor-Consignee` (OWN / DEALER) flows with automatic ShipPoint name and unique code (`SHIP...`) generation.

**Common Headers**
```http
accept: application/json
Authorization: <token>
company: <company-id>
role: <role-id>
branch: <branch-id>
Content-Type: application/json
```

**Processing Flow**
1. Validate authentication token and `company` header.
2. Check client API assignment scope (`TRN_Client_API_Assignment`).
3. Validate required fields (`code`, `state`, `city`, `postalCode`, `customer`).
4. Type is strictly `Consignor-Consignee` in Standard API (defaults to `Consignor-Consignee`).
5. Resolve `state` from State master.
6. Resolve `city` from City master.
7. Resolve `postalCode` from Postal Code Area master.
8. Resolve `consigneeType`:
   - If not provided: defaults to `DEALER` (if `dealerName` or `dealer` is provided) or `OWN` (Customer).
   - If provided: supports `OWN` / `CUSTOMER` and `DEALER`.
9. Resolve `customer` from Customer master using code, nameCode, or name.
10. For `DEALER`, attach `dealerName`; for `OWN`, set `dealerName = null`.
11. Auto-generate ShipPoint `name` as `${basePart} - ${customerName} - ${city} - ${postalCode}` if not explicitly passed.
12. Verify no duplicate active ShipPoint exists with the same name.
13. Verify uniqueness of manual `code` and save with `autoCodeGenerated: false` and `nameCode`.
14. Contact info (`contactPerson`, `contactPhone`, `contactEmail`) is optional.
15. Create ShipPoint in database and log request/response in `SU_ApiLog`.

**Request Body (Scenario 1: Consignor-Consignee - OWN)**
```json
{
  "code": "SHIP-CUST-001",
  "customer": "CUST003",
  "state": "Delhi",
  "city": "Delhi GPO",
  "postalCode": "110006",
  "address1": "Plot 45, Phase 2, Industrial Area",
  "locationName": "Industrial Hub"
}
```

**Request Body (Scenario 2: Consignor-Consignee - DEALER)**
```json
{
  "code": "SHIP-DLR-002",
  "customer": "CUST003",
  "dealerName": "Apex Motors Dealership",
  "state": "Delhi",
  "city": "Delhi GPO",
  "postalCode": "110006",
  "address1": "Shop 12, Transport Nagar",
  "locationName": "Transport Hub",
  "contactPerson": "Amit Sharma",
  "contactPhone": "9876543212",
  "contactEmail": "amit.dealer@example.com"
}
```

**Request Parameters**

| Field | Type | Required | Description |
|---|---|---|---|
| code | string | Yes | Manual unique code for ShipPoint (autoCodeGenerated is always false) |
| type | string | No | Ship Point type name. Standard API only supports `Consignor-Consignee` (default) |
| name | string | No | ShipPoint name. Auto-generated if omitted |
| consigneeType | string | No | Optional. Values: `OWN` or `DEALER`. Defaults to `OWN` (or `DEALER` if dealerName is passed) |
| customer | string | Yes | Customer Code, Name, or NameCode |
| dealerName | string | No | Dealer name (applicable when consigneeType is `DEALER`) |
| address1 | string | No | Street address line 1 |
| address2 | string | No | Street address line 2 |
| locationName | string | No | Location / landmark name |
| state | string | Yes | State name as registered in master (e.g. "Delhi") |
| city | string | Yes | City name as registered in master (e.g. "Delhi GPO") |
| postalCode | string | Yes | 6-digit postal code (e.g. "110006") |
| geofencingStatus | string | No | Geofencing status (`YES`, `NO`, `NOT_REQUIRED`) |
| latitude | number | No | Latitude coordinate |
| longitude | number | No | Longitude coordinate |
| googleLocation | string | No | Google Maps link |
| contactPerson | string | No | Contact person name (optional) |
| contactPhone | string | No | Contact phone number (optional) |
| contactEmail | string | No | Contact email address (optional) |
| branchName | string | No | Associated branch name |

**Sample cURL**
```bash
curl -X 'POST' \
  'https://dev.loginetra.com/api/standardApi/addShipPoint' \
  -H 'accept: application/json' \
  -H 'Authorization: Bearer <jwt-token>' \
  -H 'company: 2c166e08-1530-4cdb-9550-eb0676693b08' \
  -H 'Content-Type: application/json' \
  -d '{
  "type": "Consignor-Consignee",
  "consigneeType": "OWN",
  "customer": "CUST003",
  "state": "Delhi",
  "city": "Delhi GPO",
  "postalCode": "110006",
  "address1": "Plot 45, Phase 2, Industrial Area",
  "locationName": "Industrial Hub",
  "contactPerson": "Ramesh Kumar",
  "contactPhone": "9876543210",
  "contactEmail": "ramesh@example.com"
}'
```

**Success Response**
```json
{
  "status": "success",
  "data": {
    "message": "ShipPoint added successfully",
    "data": {
      "id": "b1d51a22-9e64-4899-b8fb-74ff86dc3ea9",
      "code": "SHIP00025",
      "name": "OWN - Aditya Birla Chemicals Ltd - Delhi GPO - 110006",
      "nameCode": "OWN - Aditya Birla Chemicals Ltd - Delhi GPO - 110006 (SHIP00025)",
      "consigneeType": "OWN",
      "dealerName": null,
      "customerName": "Aditya Birla Chemicals Ltd",
      "customerId": "c1a2b3c4-d5e6-7890-abcd-ef1234567890",
      "address1": "Plot 45, Phase 2, Industrial Area",
      "address2": null,
      "locationName": "Industrial Hub",
      "contactPerson": "Ramesh Kumar",
      "contactPhone": "9876543210",
      "contactEmail": "ramesh@example.com",
      "cityId": "f7837004-785e-4f6a-bd37-e9ea7d89fd8d",
      "stateId": "9f312535-0c8c-47d0-87d4-bb9b47b9e72b",
      "postalCodeId": "c90d2dc0-2a5b-48ae-93f6-9a438502aca0",
      "typeId": "13f0b838-9dbe-4b44-9501-5a2fdf9046ef"
    }
  }
}
```

**Error Responses**
```json
{
  "status": "error",
  "message": "Missing required fields (type, state, city, postalCode, contactPerson, contactPhone, contactEmail)."
}
```
```json
{
  "status": "error",
  "message": "ShipPoint type 'Consignor-Consignee' not found."
}
```
```json
{
  "status": "error",
  "message": "Customer 'CUST003' not found."
}
```
```json
{
  "status": "error",
  "message": "Consignee Type is required for Consignor-Consignee (must be OWN or DEALER)."
}
```
```json
{
  "status": "error",
  "message": "ShipPoint with name 'OWN - Aditya Birla Chemicals Ltd - Delhi GPO - 110006' already exists."
}
```

---

### 7.5 Add Vehicle

Creates a new Vehicle master record using human-readable names and values (all UUID lookups resolved internally).

- **Method**: `POST`
- **URL**: `/standardApi/addVehicle`
- **Auth**: `Authorization: <token>`, `company: <companyId>`, `branch: <branchId>`
- **Content-Type**: `application/json` (or `multipart/form-data`)

**Request Body (JSON Example)**
```json
{
  "vehicleNumber": "HR55AB8230",
  "ownershipType": "Own",
  "vehicleType": "10T Container",
  "fleetTraffic": "North Zone Traffic",
  "controllingLocation": "Delhi Fleet Hub",
  "make": "Tata",
  "model": "Prima 5530",
  "segment": "HCV",
  "emissionStandard": "BS6",
  "dealerType": "Authorized",
  "vendor": "VEN001",
  "dealerName": "ABC Motors",
  "vehicleStatus": "Active",
  "registrationDate": "2024-01-15T00:00:00.000Z",
  "ownerName": "Apex Logistics Ltd",
  "hypothecated": false,
  "isAC": true,
  "capacityRcTon": 35,
  "tareWeightTon": 12.5,
  "goodsWeightAllowedTon": 22.5,
  "grossWeightAllowedTon": 35,
  "dimensions": 32,
  "totalTyres": 10,
  "yearOfManufacturing": 2023,
  "chassisNumber": "MAT12345678ABCD",
  "engineNumber": "ENG98765432",
  "purchaseDate": "2024-01-20T00:00:00.000Z",
  "amcUpto": "2026-01-20T00:00:00.000Z",
  "initialKm": 1500,
  "gpsDevices": [
    {
      "deviceType": "AIS140",
      "vendor": "TrackMate",
      "imeiNumber": "867543210987654"
    }
  ],
  "insurances": [
    {
      "insuranceVendor": "Bajaj Allianz",
      "insuranceCompany": "Bajaj Allianz GIC",
      "policyNumber": "POL-2024-001",
      "validFrom": "2024-01-01T00:00:00.000Z",
      "validUpto": "2025-01-01T00:00:00.000Z",
      "agentCode": "AGT-101",
      "agentName": "Suresh Sharma"
    }
  ]
}
```

**Success Response (200 OK)**
```json
{
  "status": "success",
  "data": {
    "message": "Vehicle added successfully",
    "vehicle": {
      "id": "c8a41234-5678-90ab-cdef-1234567890ab",
      "vehicleNumber": "HR55AB8230",
      "ownershipType": "Own",
      "vehicleTypeId": "b089517c-2b2b-4431-adc5-59b09c12a284",
      "fleetTrafficId": "2416fc0c-36dd-4a89-8a17-60f212dde66d",
      "controllingLocationId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890"
    }
  }
}
```

**Error Responses**
```json
{
  "status": "error",
  "message": "Missing required fields (vehicleNumber, ownershipType, vehicleType)."
}
```
```json
{
  "status": "error",
  "message": "Vehicle type '10T Container' not found."
}
```
```json
{
  "status": "error",
  "message": "Controlling location / Branch 'Delhi Fleet Hub' not found."
}
```
```json
{
  "status": "error",
  "message": "A record with the same Vehicle Number already exists."
}
```

---

## 8. Important Notes

- Login API returns the token used in all authenticated APIs.
- Logout API invalidates the active session token.
- Face Register and Re-Register require exactly three images: `front`, `left`, and `right`.
- All AI APIs require `Authorization` token and `company: 80-logistic` header.
- Location utility APIs require `Authorization` token and support optional `apikey`-based runtime routing.
- Contract Rate API is authenticated using `apikey` header only.
- **Standard API** uses `application/json` — real names/codes are sent instead of database IDs.
- Standard API resolves all IDs internally — no need to lookup master data before calling.
- Standard API validates all provided names/codes against the database — invalid values return a `404` error with a descriptive message.
- Standard API GC auto-creates a booking if `bookingId` is not provided.
