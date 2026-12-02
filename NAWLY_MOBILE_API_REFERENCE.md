# Nawly Platform — Mobile API & Real-Time Reference (`v1`)

> **Source of Truth**: Generated directly from the backend implementation in `backend/` (`Nawly.Web`, `Nawly.Presentation`, `Nawly.Services`, `Nawly.Domain`, `Nawly.Persistence`, `Nawly.Shared`).  
> **Target Audience**: Customer, Courier, and Store Mobile Applications (Android / iOS / Flutter / React Native).

---

## Table of Contents

1. [Overview & Conventions](#1-overview--conventions)
2. [Authentication, Tokens, Sessions & MFA](#2-authentication-tokens-sessions--mfa)
3. [Customer Discovery, Addresses, Cart, Checkout, Orders & Payments](#3-customer-discovery-addresses-cart-checkout-orders--payments)
4. [Courier App Endpoints & Real-Time Dispatch](#4-courier-app-endpoints--real-time-dispatch)
5. [Store Portal, Profile, Support, Notifications, Media & Admin Overview](#5-store-portal-profile-support-notifications-media--admin-overview)
6. [Complete DTOs, Query Parameters & Enums Reference](#6-complete-dtos-query-parameters--enums-reference)
7. [Mobile Integration Checklist & Known Caveats](#7-mobile-integration-checklist--known-caveats)

---

## 1. Overview & Conventions

### 1.1 Base URLs, Versioning & Probes

| Environment | URL / Path | Notes |
| --- | --- | --- |
| Local Dev HTTP | `http://localhost:5082` | From `Nawly.Web/Properties/launchSettings.json` |
| Local Dev HTTPS | `https://localhost:7031` | HTTPS redirect bypasses `/health` probes (`Program.cs`) |
| REST API Prefix | `/api/v1/...` | All HTTP controllers are versioned under `/api/v1` |
| OpenAPI Spec | `GET /openapi/v1.json` | **Development only** |
| Scalar API Docs UI | `GET /scalar/v1` (or `GET /`) | **Development only** |
| Liveness Probe | `GET /health` | Anonymous, rate-limit disabled, HTTP `200` |
| Readiness Probe | `GET /health/ready` | Anonymous, rate-limit disabled, verifies PostgreSQL; HTTP `200` / `503` |
| SignalR Hubs | `/hubs/order-tracking`, `/hubs/dispatch`, `/hubs/store-orders`, `/hubs/store-catalog` | Mapped via `WebRealtimeExtensions.MapNawlyHubs()` |

---

### 1.2 JSON Serialization Rules (REST & SignalR)

Configured identically in both MVC (`Program.cs`) and SignalR (`WebRealtimeExtensions.cs`):
- **Property Names**: Standard ASP.NET Core `camelCase` (`System.Text.Json` Web defaults).
- **Enums**: **Strict String Enums** via `new JsonStringEnumConverter(namingPolicy: null, allowIntegerValues: false)`.
  - Enum names are **PascalCase** exact C# member names (e.g., `"Cash"`, `"PendingPayment"`, `"PlatformCourier"`, `"CustomerChangedMind"`).
  - **CRITICAL**: `allowIntegerValues: false` means sending numeric enum integers (such as `0`, `1`, `2`) in JSON payloads or query strings is **rejected (`400 Bad Request`)**. `[Flags]` enums (such as `NotificationChannelFlags`) likewise serialize as string names (comma-separated when combined, e.g., `"InApp, WebPush"`).
- **Dates/Times**: UTC `DateTimeOffset` formatted in ISO-8601 (e.g., `"2026-12-02T12:00:00Z"`). Schedule slots use `TimeOnly` (`"HH:mm:ss"`, e.g., `"08:00:00"`) and `DayOfWeek` (`"Sunday"`..`"Saturday"`).
- **Currency & Money**: Amounts are `decimal` rounded to 2 decimal places (`MidpointRounding.AwayFromZero`). Platform currency defaults to `"EGP"`.

---

### 1.3 Response Envelopes vs. Raw DTOs

- **Success Responses (`200 OK` / `201 Created`)**: Controllers return **raw DTOs / JSON values directly** via `ResultExtensions.ToActionResult<T>`, **NOT** wrapped inside `ApiResponse<TData>`.
  - *Note*: `Nawly.Shared/Common/Response/ApiResponse.cs` exists in the shared assembly but is **not used** by any API controller. Do not expect `{ data, isSuccess, message }` envelopes.
- **Void Success Responses (`204 No Content`)**: Operations returning non-generic `Result` return `204 No Content` with an empty body (`ResultExtensions.ToActionResult`).
- **Nullable `Result<T?>` Responses** (`GET /api/v1/cart`, `GET /api/v1/courier/deliveries/active`): Controllers call `Ok(null)` when empty. Depending on ASP.NET Core's `HttpNoContentOutputFormatter`, mobile clients may receive **`204 No Content` (empty body)** or `200 OK` with `null` — handle both cleanly.

---

### 1.4 HTTP Status Codes & RFC 9457 `ProblemDetails` Errors

| Status | Source | Content-Type | When Used |
| --- | --- | --- | --- |
| `200 OK` | `HandleResult(Result<T>)` | `application/json` | Successful read or state-mutating request returning a DTO |
| `201 Created` | `HandleResult(Result<T>, 201)` | `application/json` | Resource creation (`POST /orders`, `/addresses`, `/apply`, etc.) |
| `204 No Content` | `HandleResult(Result)` | *(empty)* | Void commands (`DELETE`, `logout`, `mark-read`, `pause`, etc.) |
| `400 Bad Request` | `Error.Validation` / `ValidationActionFilter` | `application/problem+json` | Input/FluentValidation failure or invalid `Idempotency-Key` |
| `401 Unauthorized` | `Error.Unauthorized` / JWT Bearer | `application/problem+json` | Missing/expired/revoked JWT, `mfa_challenge` on API, bad login/OTP |
| `403 Forbidden` | `Error.Forbidden` / Policy | `application/problem+json` | Role/policy mismatch, unapproved store/courier, COD blocked |
| `404 Not Found` | `Error.NotFound` | `application/problem+json` | Entity not found or hidden from unauthorized viewer |
| `409 Conflict` | `Error.Conflict` / `DbUpdateConcurrencyException` | `application/problem+json` | State transition invalid, `xmin` concurrency conflict, duplicate phone/coupon, different store cart |
| `422 Unprocessable Entity` | `Error.Unprocessable` / `BusinessRuleValidationException` | `application/problem+json` | Domain rule failure (insufficient stock, store closed, OTP cooldown, COD cap) |
| `423 Locked` | `Error.Locked` | `application/problem+json` | Delivery PIN locked after `5` failed verification attempts |
| `429 Too Many Requests` | Rate limiter / `Error.TooManyRequests` | `application/problem+json` | Rate-limit exceeded, OTP per-phone cap, KYC storage quota |
| `499 Client Closed Request` | `GlobalExceptionMiddleware` | *(empty)* | Client aborted HTTP connection mid-request |
| `500 Internal Server Error` | `GlobalExceptionMiddleware` | `application/problem+json` | Unhandled server error (`server.unexpected_error`) |
| `503 Service Unavailable` | `[OnlinePaymentsGate]` / `Error.ServiceUnavailable` | `application/problem+json` | Online payments disabled (`payment.online_disabled`), SMS failure, WebPush unconfigured |

#### Error Body Shapes (`ProblemDetails`)

Mobile HTTP interceptors must handle **all three** `ProblemDetails` extensions emitted by the backend:

1. **Application `Error` (`ResultExtensions.CreateProblemResult`) & `[OnlinePaymentsGate]` & `429` Rate Limiter**:
   ```json
   {
     "type": "https://httpstatuses.io/422",
     "title": "order.insufficient_stock",
     "status": 422,
     "detail": "'Special Tagine' just sold out or has insufficient stock.",
     "instance": "/api/v1/orders",
     "code": "order.insufficient_stock",
     "traceId": "0194..."
   }
   ```
2. **FluentValidation Failure (`ValidationActionFilter.BuildValidationErrorResult`)** — `code` is `"common.validation_failed"`, `errors` is a **`Dictionary<string, string[]>`**:
   ```json
   {
     "type": "https://httpstatuses.io/400",
     "title": "One or more validation errors occurred.",
     "status": 400,
     "detail": "Request validation failed.",
     "instance": "/api/v1/orders",
     "code": "common.validation_failed",
     "traceId": "0194...",
     "errors": {
       "AddressId": ["Delivery address is required for delivery orders."]
     }
   }
   ```
3. **Middleware Exceptions (`GlobalExceptionMiddleware.WriteProblemDetailsAsync`)** — emits **`correlationId`** (instead of `traceId`) and optional `string[]` `errors`:
   ```json
   {
     "type": "https://httpstatuses.io/409",
     "title": "common.concurrency_conflict",
     "status": 409,
     "detail": "This record was modified by another request. Please refresh and try again.",
     "instance": "/api/v1/courier/offers/.../accept",
     "code": "common.concurrency_conflict",
     "correlationId": "0194..."
   }
   ```

---

### 1.5 Request Headers

| Header | Required Where | Rules & Behavior |
| --- | --- | --- |
| `Authorization` | Protected REST endpoints | `Bearer <accessToken>`. **SignalR** connections instead pass `?access_token=<jwt>` on `/hubs/*` query strings (`WebSecurityExtensions.cs`). |
| `Idempotency-Key` | `POST /api/v1/orders` *(header or body)*<br>`POST /api/v1/payments/orders/{orderId}/initiate` *(header only)* | Must be a valid **non-empty GUID**. Malformed GUID -> `400` (`*.invalid_idempotency_key`); missing/empty GUID -> `400` (`*.idempotency_required`). Replaying the same key returns the existing `OrderDetailsDto` / `InitiatePaymentResponseDto`. |
| `X-Correlation-Id` | Optional on all requests | 1–64 chars matching `[a-zA-Z0-9._-]`. Server generates a UUIDv7 if missing/invalid and echoes `X-Correlation-Id` in every response (`CorrelationIdMiddleware`). |
| `Accept-Language` | Optional *(informational)* | **Not used to filter JSON responses**: localized entities return both English and Arabic properties side-by-side (`name` + `nameAr`, `storeName` + `storeNameAr`). User notification/SMS language is governed by `ProfileDto.preferredLanguage` (`"Ar"` / `"En"`). |
| `Content-Type` | JSON vs Upload endpoints | `application/json` for standard endpoints; `multipart/form-data` with field name `file` for `/upload` endpoints. |

---

### 1.6 Rate-Limiting Policies (`WebSecurityExtensions.cs`)

All API controllers inherit `[EnableRateLimiting("general-api")]`, overridden on sensitive endpoints:

| Policy Name | Partition Key | Prod/Staging Limit | Dev Limit | Endpoints |
| --- | --- | --- | --- | --- |
| `general-api` | `user:{userId}` or `ip:{clientIp}` | `600 req / 1 min` | `600 req / 1 min` | Default across all controllers |
| `auth-otp` | Client IP | `5 req / 5 min` | `25 req / 5 min` | `POST /api/v1/auth/otp/request` *(plus service-level 60s cooldown & 5/15m per-phone limit)* |
| `auth-login` | Client IP | `10 req / 5 min` | `50 req / 5 min` | `otp/verify`, `register`, `password/reset`, `login/password`, `mfa/verify`, `mfa/enable`, `mfa/disable`, `token/refresh`, `discovery/stores/apply`, `courier/apply`, `profile/password` |
| `pin-verify` | `pin:{userKey}:{orderId\|deliveryId}` | `5 req / 5 min` *(per user + normalized GUID)* | `15 req / 5 min` | `POST /api/v1/courier/deliveries/{deliveryId}/delivered`, `POST /api/v1/store-portal/orders/{orderId}/complete` |
| `kyc-upload` | `kyc:{clientIp}` | `6 req / 15 min` | `30 req / 15 min` | `POST /api/v1/courier/apply/upload` |
| `media-upload` | `media:{user\|ip}` | `30 req / 5 min` | `30 req / 5 min` | `POST /api/v1/courier/media/upload`, `POST /api/v1/store-portal/media/upload` |

---

### 1.7 Roles & Portal Scoping (`RoleNames` & Policies)

| Role (`RoleNames`) | Portal / Endpoints | Scoping & Access Notes |
| --- | --- | --- |
| `Customer` | `/api/v1/discovery/*`, `/addresses/*`, `/cart/*`, `/orders/*`, `/payments/*`, `/profile/*`, `/notifications/*` | Customer profile auto-created lazily on first cart/checkout if absent. Most customer endpoints only require `[Authorize]` + ownership checks rather than a `Customer` role claim, except policy-restricted portals. |
| `Courier` | `/api/v1/courier/*` *(except `/apply*`)* + `DispatchHub` | Requires `Courier` policy (`RoleNames.Courier`). Must have `CourierStatus.Approved` to go online or update location. |
| `StoreOwner` | `/api/v1/store-portal/*` + `StoreOrdersHub` | Full access to `VendorOrderAccess` and `VendorOwnerAccess` endpoints (settings, opening hours, staff, menu CRUD, replies, finance, media). |
| `StoreStaff` | `/api/v1/store-portal/*` + `StoreOrdersHub` | Access to `VendorOrderAccess` endpoints (`dashboard`, `orders/*`, `settings` GET, `opening-hours` GET, `pause`, `resume`, `menu` GET, `products/{id}` GET, `products/{id}/availability` PATCH, `reviews` GET). Blocked (`403`) from `VendorOwnerAccess`. |
| `AdminSuper`, `AdminOperations`, `AdminFinance`, `AdminSupport` | `/api/v1/admin/*` + Admin overrides | Admin roles can inspect/operate store portal endpoints by passing `?storeId={guid}` (`TryResolveStoreId`). Vendor accounts cannot supply a different `storeId` (`403 store.forbidden_store_scope`); JWT `store_id` claim is authoritative. |

---

### 1.8 Phase 1 Operational Flags, Egyptian Phone Normalization & Timezone

- **Phase 1 Payment Mode**: `Payments:OnlinePaymentsEnabled` defaults to **`false`** (`appsettings.json` + seeded `SystemSettings`).
  - Only `PaymentMethod.Cash` (`"Cash"`) works when online payments are disabled.
  - Choosing `"Card"` or `"Wallet"` at checkout fails quote (`checkout.payment_method_disabled`) and checkout (`422 order.payment_method_disabled`).
  - Calling endpoints decorated with `[OnlinePaymentsGate]` (`POST /api/v1/payments/orders/{orderId}/initiate`, `POST /api/v1/webhooks/payments/{provider}`, `POST /api/v1/admin/payments/{paymentId}/refund`) returns **`503 Service Unavailable`** (`payment.online_disabled`) while disabled.
- **Default Operational Thresholds (`NawlyOperationalOptions` / `appsettings.json` / `SystemSettings`)**:
  - `Operations:DefaultCommissionRate`: `0.12` (12%)
  - `Operations:NewAccountCodLimitEgp`: `300` EGP (applies while `CustomerProfile.CompletedOrders < 3`)
  - `Operations:StoreAcceptTimeoutMinutes`: `5` min (`OrderTimeoutWorker` auto-rejects `Placed` orders older than this)
  - `Operations:MaxCourierCashOnHandLimitEgp`: `2000` EGP
  - `Operations:DispatchOfferValiditySeconds`: `30` sec (clamped `10..300`)
  - `Operations:DispatchMaxWaves`: `3` waves
  - `Operations:BaseCourierPayout`: `12.0` EGP + `Operations:PerKmCourierPayout`: `3.0` EGP/km
  - `Operations:DefaultTravelMinutes`: `15` min
- **Egyptian Phone Normalization (`PhoneNumber.TryParseEgyptianMobile`)**:
  - Strips non-digit characters (except `+`), accepts `00201...`, `201...` (12 digits), `01...` (11 digits), `1...` (10 digits), or `+201...`, and normalizes to strict E.164: **`^\+20(10|11|12|15)\d{8}$`** (e.g., `"01012345678"` -> `"+201012345678"`).
- **Timezone Anchoring (`SystemClock`)**:
  - Store opening hours (`IsOpenNow`), `"Paused Until Tomorrow"` (`06:00` local next day), and daily order numbers (`NAW-yyyyMMdd-0001`) are evaluated in **`Africa/Cairo`** (`Egypt Standard Time`), while all persisted timestamps are **UTC** (`DateTimeOffset`).

---

### 1.9 Pagination Envelopes (`PaginationResponse<T>`, `CursorPaginationResponse<T>`, `BaseQueryParam`)

- **Query Parameters (`BaseQueryParam`)**:
  - `pageIndex`: default `1`, values `< 1` clamped to `1`.
  - `pageSize`: default `20`, clamped `1..50` (`MaxPageSize = 50`).
  - `search`: trimmed; empty/whitespace becomes `null`.
  - `cursor`: optional string property on `BaseQueryParam` (defined for forward keyset support).
- **Standard Envelope Returned by Paginated Endpoints (`PaginationResponse<TData>`)**:
  ```json
  {
    "pageIndex": 1,
    "pageSize": 20,
    "totalCount": 42,
    "data": []
  }
  ```
- **Alternative Envelope Defined in `Nawly.Shared` (`CursorPaginationResponse<TData>`)**: `{ "data": [], "nextCursor": null, "totalCount": null }` — present in `Nawly.Shared`, though all current REST controllers return `PaginationResponse<T>` or `IReadOnlyList<T>`.
- **`OpenNow` Store Search Behavior**: When `openNow=true` on `GET /api/v1/discovery/stores`, `StoreService` evaluates `IsCurrentlyOpen` in `Africa/Cairo` local time across all matching DB stores **before** applying `Skip`/`Take`, ensuring accurate `totalCount` and full pages.

---

## 2. Authentication, Tokens, Sessions & MFA

Base Route: `/api/v1/auth` (`AuthController`).  
*Cookie note for Web vs. Mobile*: Auth endpoints that issue/refresh tokens also set/read an `HttpOnly` cookie named `nawly_refresh_token` (`Path=/api/v1/auth`). **Native mobile apps should pass `refreshToken` explicitly in the JSON request body** and store tokens securely (`Keychain` / `EncryptedSharedPreferences`).

### 2.1 Auth & Session Endpoints

| Method & Route | Auth / Rate Limit | Request Body | Success Response | Key Error Codes |
| --- | --- | --- | --- | --- |
| `POST /api/v1/auth/otp/request` | Anonymous<br>`auth-otp` | `RequestOtpDto` (`purpose`: `"Login"`, `"Register"`, `"PasswordReset"`, `"PhoneChange"`, `"SensitiveAction"`) | `200 OK`: `RequestOtpResponseDto` | `400 auth.invalid_phone`, `400 auth.invalid_otp_purpose`, `422 auth.otp_cooldown` (`60s`), `429 auth.otp_rate_limited` (`5 / 15m`), `503 sms.delivery_failed` |
| `POST /api/v1/auth/otp/verify` | Anonymous<br>`auth-login` | `VerifyOtpDto` (`purpose` **must** be `"Login"`) | `200 OK`: `LoginResponseDto` | `400 auth.invalid_otp_purpose`, `400 auth.invalid_phone`, `401 auth.invalid_credentials` |
| `POST /api/v1/auth/register` | Anonymous<br>`auth-login` | `RegisterCustomerDto` | `200 OK`: `LoginResponseDto` | `400 auth.invalid_phone`, `400 auth.user_creation_failed`, `401 auth.invalid_credentials` (bad OTP / existing phone), `409 auth.email_already_registered` |
| `POST /api/v1/auth/password/reset` | Anonymous<br>`auth-login` | `ResetPasswordWithOtpDto` | `200 OK`: `LoginResponseDto` | `400 auth.invalid_phone`, `400 auth.password_reset_failed`, `401 auth.invalid_credentials` |
| `POST /api/v1/auth/login/password` | Anonymous<br>`auth-login` | `LoginRequestDto` (`identifier` = phone or email) | `200 OK`: `LoginResponseDto` | `401 auth.invalid_credentials` (also returned when locked out / inactive) |
| `POST /api/v1/auth/mfa/verify` | Anonymous<br>`auth-login` | `VerifyMfaRequestDto` (`challengeToken` + 6-digit TOTP `code` OR `isRecoveryCode: true`) | `200 OK`: `LoginResponseDto` | `401 auth.invalid_mfa_challenge`, `401 auth.invalid_mfa_code`, `401 auth.invalid_credentials` |
| `POST /api/v1/auth/mfa/setup` | `[Authorize]`<br>`general-api` | *(empty)* | `200 OK`: `MfaSetupResponseDto` (`sharedKey`, `authenticatorUri`) | `400 auth.mfa_setup_failed`, `404 auth.user_not_found` |
| `POST /api/v1/auth/mfa/enable` | `[Authorize]`<br>`auth-login` | `EnableMfaRequestDto` | `200 OK`: `EnableMfaResponseDto` (`recoveryCodes`, 10 codes) | `400 auth.mfa_not_initialized`, `400 auth.invalid_mfa_code`, `400 auth.mfa_enable_failed`, `404 auth.user_not_found` |
| `POST /api/v1/auth/mfa/disable` | `[Authorize]`<br>`auth-login` | `DisableMfaRequestDto` | `204 No Content` | `400 auth.mfa_disable_failed`, `401 auth.invalid_credentials`, `404 auth.user_not_found` |
| `POST /api/v1/auth/token/refresh` | Anonymous<br>`auth-login` | `RefreshTokenRequestDto?` *(optional if cookie present)* | `200 OK`: `AuthTokenDto` *(note: raw DTO, NOT wrapped in `LoginResponseDto`!)* | `401 auth.refresh_token_missing`, `401 auth.invalid_refresh_token`, `401 auth.refresh_token_reused`, `401 auth.refresh_token_expired`, `403 auth.user_suspended` |
| `POST /api/v1/auth/logout` | Anonymous<br>`general-api` | `LogoutRequestDto?` *(optional if cookie present)* | `204 No Content` | *(idempotent)* |
| `POST /api/v1/auth/logout-all` | `[Authorize]`<br>`general-api` | *(empty)* | `204 No Content` | `401 auth.unauthorized` |
| `GET /api/v1/auth/sessions` | `[Authorize]`<br>`general-api` | *(none)* | `200 OK`: `IReadOnlyList<SessionDto>` | `401 auth.unauthorized` |
| `DELETE /api/v1/auth/sessions/{sessionId:guid}` | `[Authorize]`<br>`general-api` | *(none)* | `204 No Content` | `401 auth.unauthorized`, `404 auth.session_not_found` |

### 2.2 Token Lifetimes, JWT Claims, MFA Challenge & Rotation Rules

1. **Lifetimes & Identity Lockout**:
   - **Access Token**: `15 minutes` default (`Jwt:AccessTokenMinutes = 15`), `ClockSkew = 30 seconds`.
   - **Refresh Token**: `14 days` default (`Jwt:RefreshTokenDays = 14`), 64 random bytes Base64URL-encoded without padding, stored SHA-256 HMAC-hashed in DB with a shared `FamilyId`.
   - **OTP Challenges**: `5 minutes` expiry, `60s` cooldown between requests, max `5` requests per normalized phone per `15 minutes`, max `5` wrong verification attempts (`OtpChallenge.MaxAllowedAttempts = 5`).
   - **ASP.NET Identity Password & Lockout Policy** (`PersistenceServiceExtensions.cs`):
     - Password: min `8` chars, requires digit + lowercase ASCII (`RequireUppercase = false`, `RequireNonAlphanumeric = false`; note `LoginRequestDtoValidator` allows min 6 on login input while registration/reset/change require 8 + `[a-z]` + `[0-9]`).
     - Lockout: enabled for new users, `MaxFailedAccessAttempts = 5`, `DefaultLockoutTimeSpan = 15 minutes` (triggers on failed password or MFA attempts).
2. **JWT Access Token Claims (`TokenService.cs`)**:
   - `sub` & `nameid` (`ClaimTypes.NameIdentifier`): `Guid` user ID
   - `jti`: unique token ID (also matched by `/auth/sessions` to set `isCurrent`)
   - `iat` (Unix seconds) & `iat_ms` (Unix milliseconds — checked against `ISessionRevocationCache`)
   - `phone_number`, `name`, `preferred_language` (`"Ar"` or `"En"`)
   - `role` (`ClaimTypes.Role`): one claim per role (e.g., `"Customer"`, `"StoreOwner"`, `"StoreStaff"`, `"Courier"`)
   - `store_id`: optional `Guid` string if user has an active `StoreStaff` assignment
   - `courier_id`: optional `Guid` string if user has a `CourierProfile` (triggers auto-join to `courier:{courierId}` in `DispatchHub`)
3. **`mfa_challenge` Token Rules**:
   - When `requiresMfa == true`, `LoginResponseDto.tokens` is `null` and `mfaChallengeToken` is returned.
   - `mfaChallengeToken` is signed with audience `"{Jwt:Audience}.mfa"` (e.g., `"Nawly.Clients.mfa"`), expires in `5 minutes`, and contains `mfa_challenge: "true"`.
   - Both JWT audience validation and `WebSecurityExtensions.OnTokenValidated` **reject** `mfa_challenge` tokens on all regular API endpoints and SignalR hubs. It is **only** valid for `POST /api/v1/auth/mfa/verify` (max `3` failed attempts per challenge via `AuthService.MaxMfaChallengeAttempts = 3`).
4. **Anti-Enumeration Decoys & Admin OTP Blocking**:
   - `POST /api/v1/auth/otp/request` persists a locked-out decoy challenge and still returns `200 OK` (`RequestOtpResponseDto`) when: (a) registering with an already-existing phone, (b) requesting login/reset for a non-existent or suspended phone, or (c) requesting `OtpPurpose.Login` for an **admin role account** (`AdminSuper`, `AdminOperations`, `AdminFinance`, `AdminSupport`). Both `request` and `verify` deny SMS OTP login for admins.
5. **Refresh Token Rotation & Immediate Reuse Revocation**:
   - Calling `POST /api/v1/auth/token/refresh` atomically marks the old `RefreshToken` revoked (`"Rotated"`) and issues a new token under the same `FamilyId`.
   - Reusing an already-revoked refresh token immediately revokes the **entire token family** and returns `401 auth.refresh_token_reused`. Mobile clients must serialize concurrent refresh calls behind a single-flight lock!
   - `POST /api/v1/auth/logout-all`, `POST /api/v1/auth/password/reset`, `POST /api/v1/profile/password`, `DELETE /api/v1/store-portal/staff/{staffUserId}`, and admin user suspension invalidate active JWTs immediately via `ISessionRevocationCache`.

---

## 3. Customer Discovery, Addresses, Cart, Checkout, Orders & Payments

### 3.1 Discovery & Favorites (`/api/v1/discovery/*` — `DiscoveryController`)

| Method & Route | Auth / Rate Limit | Query / Body | Success Response | Notes & Error Codes |
| --- | --- | --- | --- | --- |
| `GET /api/v1/discovery/banners` | Anonymous | *(none)* | `200 OK`: `IReadOnlyList<BannerDto>` | Returns active banners within schedule window |
| `GET /api/v1/discovery/zones` | Anonymous | *(none)* | `200 OK`: `IReadOnlyList<DeliveryZoneDto>` | `activeOnly = true` |
| `GET /api/v1/discovery/areas` | Anonymous | Query: `zoneId?: Guid` | `200 OK`: `IReadOnlyList<AreaDto>` | `activeOnly = true` |
| `GET /api/v1/discovery/categories` | Anonymous | *(none)* | `200 OK`: `IReadOnlyList<StoreCategoryDto>` | `activeOnly = true` |
| `GET /api/v1/discovery/stores` | Anonymous | Query: `StoreQueryParams` (`pageIndex`, `pageSize`, `search`, `areaId`, `categoryId`, `openNow`, `sort`) | `200 OK`: `PaginationResponse<StoreSummaryDto>` | Controller overrides `status = StoreStatus.Active`. `sort`: `rating`, `delivery_fee`, `min_order`, `eta`. `openNow=true` filters in `Africa/Cairo` time *before* pagination. |
| `GET /api/v1/discovery/stores/{slug}` | Anonymous | Path: `slug: string` | `200 OK`: `StoreDetailsDto` | `404 store.not_found` if not found or `Status != Active` |
| `GET /api/v1/discovery/stores/by-id/{storeId:guid}` | Anonymous | Path: `storeId: Guid` | `200 OK`: `StoreDetailsDto` | `404 store.not_found` if not found or `Status != Active` |
| `GET /api/v1/discovery/stores/{storeId:guid}/menu` | Anonymous | Path: `storeId: Guid` | `200 OK`: `StoreMenuDto` | `includeUnavailable = false`; `404 store.not_found` if store inactive |
| `GET /api/v1/discovery/stores/{storeId:guid}/reviews` | Anonymous | Path: `storeId: Guid`<br>Query: `ReviewQueryParams` (`pageIndex`, `pageSize`, `rating`) | `200 OK`: `PaginationResponse<ReviewDto>` | Controller forces `status = ReviewStatus.Visible` |
| `GET /api/v1/discovery/products` | Anonymous | Query: `ProductQueryParams` (`pageIndex`, `pageSize`, `search`, `storeId`, `menuCategoryId`, `availableOnly`) | `200 OK`: `PaginationResponse<ProductDto>` | `availableOnly` defaults to `true` if omitted; restricted to active stores |
| `POST /api/v1/discovery/stores/apply` | Anonymous<br>`auth-login` | Body: `ApplyStoreDto` | `201 Created`: `StoreDetailsDto` | Creates `AppUser` (`StoreOwner`), `Store` (`Status = Pending`), opening hours & zone links inside a DB transaction (`409 store.owner_phone_exists` if phone exists) |
| `GET /api/v1/discovery/favorites` | `[Authorize]` | *(none)* | `200 OK`: `IReadOnlyList<StoreSummaryDto>` | User's favorite stores |
| `POST /api/v1/discovery/favorites/{storeId:guid}` | `[Authorize]` | Path: `storeId: Guid` | `204 No Content` | Idempotent favorite add (`404 store.not_found`) |
| `DELETE /api/v1/discovery/favorites/{storeId:guid}` | `[Authorize]` | Path: `storeId: Guid` | `204 No Content` | Removes store from favorites |

---

### 3.2 Customer Delivery Addresses (`/api/v1/addresses/*` — `AddressesController`)

All endpoints require `[Authorize]` (`401 auth.unauthorized`). Contact phone uses Egyptian mobile validation/E.164 normalization.

| Method & Route | Request | Success Response | Error Codes |
| --- | --- | --- | --- |
| `GET /api/v1/addresses` | *(none)* | `200 OK`: `IReadOnlyList<AddressDto>` | `401` |
| `POST /api/v1/addresses` | Body: `CreateAddressDto` | `201 Created`: `AddressDto` | `400 common.validation_failed`, `404` invalid/inactive `AreaId` |
| `PUT /api/v1/addresses/{addressId:guid}` | Body: `UpdateAddressDto` | `200 OK`: `AddressDto` | `400`, `404` |
| `DELETE /api/v1/addresses/{addressId:guid}` | *(none)* | `204 No Content` | `404` |
| `POST /api/v1/addresses/{addressId:guid}/default` | *(none)* | `200 OK`: `AddressDto` | `404` |

---

### 3.3 Shopping Cart, Quote & Coupon Validation (`/api/v1/cart/*` — `CartController`)

All endpoints require `[Authorize]`. A customer can only hold items from **one store at a time**.

| Method & Route | Request Body | Success Response | Key Rules & Error Codes |
| --- | --- | --- | --- |
| `GET /api/v1/cart` | *(none)* | `200 OK` (`CartDto`) or `204 No Content` / `null` when empty | `CartDto.itemsSubtotal` reflects product base price + selected option deltas |
| `POST /api/v1/cart/items` | `UpsertCartItemDto` | `200 OK`: `CartDto` | **Additive quantity** if matching `productId` + exact `note` + same `selectedOptionIds` (`Math.Min(99, existing.Quantity + quantity)`). Max `50` line items (`422 cart.max_items_exceeded`). Rejects items from a different store with `409 cart.different_store` unless `replaceCartIfDifferentStore = true`. Validates option group `minSelect`/`maxSelect` (`400 cart.invalid_option` / `cart.option_group_min` / `cart.option_group_max`). |
| `DELETE /api/v1/cart/items/{cartItemId:guid}` | *(none)* | `200 OK`: `CartDto` | `404 cart.not_found` / `404 cart.item_not_found` |
| `DELETE /api/v1/cart` | *(none)* | `204 No Content` | Soft-deletes active cart & clears items |
| `POST /api/v1/cart/quote` | `CartQuoteRequestDto` | `200 OK`: `CartQuoteResponseDto` | `404 cart.empty` if no items. Returns `isValid` + `violations[]` list rather than failing HTTP on business-rule warnings (`store.closed`, `cart.item_unavailable`, `cart.insufficient_stock`, `address.required`, `address.invalid`, `address.out_of_range`, `address.outside_zone_polygon`, `cart.min_order`, `coupon.invalid`, `checkout.payment_method_disabled`, `checkout.cod_blocked`, `checkout.cod_limit_exceeded`). |
| `POST /api/v1/cart/coupon/validate` | `ValidateCouponRequestDto` | `200 OK`: `CouponValidationDto` | Returns `{ isValid, code, discountAmount, failureReason, couponType }` |

---

### 3.4 Orders, Pricing, COD Rules & Reviews (`/api/v1/orders/*` — `OrdersController`)

All endpoints require `[Authorize]`.

| Method & Route | Headers / Params | Success Response | Key Behavior & Error Codes |
| --- | --- | --- | --- |
| `POST /api/v1/orders` | Header `Idempotency-Key` *(required non-empty GUID unless `request.IdempotencyKey` is non-empty)*<br>Body: `PlaceOrderRequestDto` | `201 Created`: `OrderDetailsDto` | Uses per-customer checkout lock + unique `(CustomerId, IdempotencyKey)` index. Same key replays the existing `OrderDetailsDto` (note: returned status is `201 Created` on controller). Errors: `400 order.idempotency_required` / `order.invalid_idempotency_key`, `403 order.cod_blocked`, `404 order.address_not_found`, `409 order.insufficient_stock` (race loss), `422 order.empty_cart` / `order.store_closed` / `order.pickup_only` / `order.min_order_not_met` / `order.insufficient_stock` / `order.invalid_coupon` / `order.payment_method_disabled` / `order.cod_limit_exceeded`. |
| `GET /api/v1/orders` | Query: `OrderQueryParams` (`pageIndex`, `pageSize`, `search`, `status`, `fromDate`, `toDate`) | `200 OK`: `PaginationResponse<OrderSummaryDto>` | Scoped to authenticated customer |
| `GET /api/v1/orders/{orderId:guid}` | Path: `orderId: Guid` | `200 OK`: `OrderDetailsDto` | Accessible to order's Customer, matching Store staff, assigned Courier, or Admin. `403 order.forbidden` / `404 order.not_found`. |
| `POST /api/v1/orders/{orderId:guid}/cancel` | Path: `orderId: Guid`<br>Body: `CancelOrderDto` | `200 OK`: `OrderDetailsDto` | Allowed **only** while `Status` is `PendingPayment` or `Placed` (`409 order.cancellation_requires_approval` once accepted). Allowed `ReasonCode`: `CustomerChangedMind`, `DuplicateOrder`, `Other` (`reasonText` required when `Other`). If order had a captured online payment, refund runs **post-commit** (cancellation always commits even if gateway refund fails). |
| `POST /api/v1/orders/{orderId:guid}/review` | Path: `orderId: Guid`<br>Body: `CreateReviewDto` | `201 Created`: `ReviewDto` | Only allowed on `OrderStatus.Delivered` (`422 review.order_not_delivered`); 1 review per order (`409 review.already_submitted`). |

#### Pricing, COD Cap & Confirmation PIN Exposure Rules
- **Pricing (`DefaultPricingPolicy`)**:
  - `FulfilmentType.Pickup` -> `deliveryFee = 0`.
  - `FulfilmentType.Delivery` -> `baseFee` (store override or zone base) `+ perKmFee * distanceKm`, waived (`0m`) if `!isFreeDeliveryCoupon` and `subtotal >= zone.FreeDeliveryThreshold`.
  - If `PaymentMethod == Cash` and `CashRoundingIncrement > 0`, `total` is rounded with `cashRounding` delta recorded (`0m` by default).
- **New Account COD Limit (`CustomerProfile.IsNewAccountForCodCap`)**: Customers with fewer than **`3` completed deliveries** (`CompletedOrders < 3`) are capped at **`300` EGP** (`Checkout:NewAccountCodLimitEgp`) for Cash orders. After `>= 3` no-shows (`RecordNoShow`), `IsCodBlocked` becomes `true` (`403 order.cod_blocked`).
- **Role-Based PII & `DeliveryConfirmationCode` Visibility (`OrderMappingExtensions.ToDetailsDto`)**:
  - `deliveryConfirmationCode` (4-digit PIN generated on `FulfilmentType.Delivery` orders) is returned **ONLY** when the caller is the **Customer**, `Status == OrderStatus.PickedUp`, and `!IsTerminal`. It is `null` in all other states/roles (including `ReadyForPickup`, `Delivered`, Store, Courier, Admin).
  - `courierPhone` is **hidden (`null`)** from `Store` viewers and cleared for all non-Admin viewers once the order reaches a terminal state (`Delivered`, `Rejected`, `Cancelled`, `Failed`).
  - Customer address fields (`addressLabel`, `areaName`, `addressDescription`, `building`, `floor`, `apartment`) are `null` for `Pickup` orders and cleared when a `Courier` views a terminal order (`customerPhone` becomes `""`).

#### Order Status State Machine (`Order.cs`)

```
[Card/Wallet Checkout] --> PendingPayment --(Webhook Success)--> Placed
[Cash Checkout]        -----------------------------------------> Placed

Placed --(Store Accept)--> Accepted --(Store Preparing)--> Preparing --(Store Ready)--> ReadyForPickup
                                                                                              |
   +--- Pickup / SelfDelivery: Store Complete -----------------------+                        |
   +--- SelfDelivery: Store out-for-delivery -> PickedUp --(PIN)----> Delivered              |
   +--- PlatformCourier: Courier PickedUp -----------------(PIN)----> Delivered              v (ReadyForPickup triggers Delivery creation & Dispatch Wave 1)

Terminal Exits:
- PendingPayment / Placed --(Customer Cancel)--------> Cancelled
- PendingPayment / Placed --(Store Reject / Timeout)-> Rejected
- Accepted / Preparing    --(Store/Admin Cancel)-----> Cancelled
- ReadyForPickup/PickedUp --(Courier MarkFailed)-----> Failed
```

---

### 3.5 Payments (`/api/v1/payments/*` — `PaymentsController` & `WebhooksController`)

| Method & Route | Auth / Gate | Headers / Params | Success Response | Error Codes |
| --- | --- | --- | --- | --- |
| `POST /api/v1/payments/orders/{orderId:guid}/initiate` | `[Authorize]`<br>`[OnlinePaymentsGate]` | **Required Header**: `Idempotency-Key: <Guid>` *(header only; no body)* | `200 OK`: `InitiatePaymentResponseDto` (`redirectUrl`, `clientSecret`, `expiresAt`) | `503 payment.online_disabled` *(Phase 1 default)*, `400 payment.idempotency_required` / `payment.invalid_idempotency_key`, `400 payment.cash_not_online`, `403 payment.forbidden`, `404 payment.order_not_found`, `409 payment.invalid_order_state` |
| `GET /api/v1/payments/orders/{orderId:guid}` | `[Authorize]` | Path: `orderId: Guid` | `200 OK`: `PaymentDto` | Verified via `GetOrderDetailsAsync`; `403`, `404 payment.not_found` |
| `POST /api/v1/webhooks/payments/{provider}` *(Server-to-Server Only)* | `[AllowAnonymous]`<br>`[OnlinePaymentsGate]` | HMAC signature header (`X-Signature` / `signature` / `hmac`) + raw JSON | `200 OK`: `WebhookProcessResultDto` | **Do not call from mobile apps.** Validates HMAC signature (`401`), payment state guards (`IgnoredStateTransition`), amount/currency (`400 payment.webhook_amount_mismatch`), and cancelled orders (`CapturedForCancelledOrder`). |

---

## 4. Courier App Endpoints & Real-Time Dispatch

Base Route: `/api/v1/courier` (`CouriersController`).

### 4.1 Courier Onboarding, Profile, Shifts, Dispatch Offers & Deliveries

| Method & Route | Auth / Rate Limit | Request / Query | Success Response | Key Behavior & Error Codes |
| --- | --- | --- | --- | --- |
| `POST /api/v1/courier/apply` | Anonymous<br>`auth-login` | Body: `ApplyCourierDto` | `201 Created`: `CourierProfileDto` | Creates `AppUser` (`Courier` role) + `CourierProfile` (`Status = Pending`) in a transaction. Password min 8 chars. `409 courier.phone_exists`, `404 courier.area_not_found`. |
| `POST /api/v1/courier/apply/upload` | Anonymous<br>`kyc-upload` | `multipart/form-data` (`file`), max 5 MB | `201 Created`: `UploadedFileDto` | Saves JPEG/PNG/WebP (max `4096x4096`, `16MP`, EXIF stripped & re-encoded) into encrypted private folder `courier-kyc`. `url` is a signed private URL (15m TTL); store `storageKey` in `ApplyCourierDto.NationalIdImageRef`. `429 storage.kyc_quota_exceeded` if KYC quota reached. |
| `GET /api/v1/courier/profile` | `Courier` | *(none)* | `200 OK`: `CourierProfileDto` | `404 courier.not_found` |
| `PUT /api/v1/courier/profile` | `Courier` | Body: `UpdateCourierProfileDto` | `200 OK`: `CourierProfileDto` | Updates `vehicleType`, `photoRef`, `licensePlate`, `areaId` |
| `POST /api/v1/courier/online` | `Courier` | Body: `ToggleCourierOnlineDto` | `200 OK`: `CourierProfileDto` | Requires `CourierStatus.Approved` (`403 courier.not_approved`); opens/closes `CourierShift` row |
| `POST /api/v1/courier/location` | `Courier` | Body: `CourierLocationUpdateDto` | `204 No Content` | Requires `Approved` (`403`). Lat `[-90, 90]`, Lng `[-180, 180]`, Heading `[0, 360]`, Speed `>= 0`. Server ignores client `recordedAt` timestamp for dispatch freshness, coalesces DB history inserts to `>= 30s`, and **immediately** emits `CourierLocationUpdated` to `order:{orderId}` groups for all active deliveries. |
| `GET /api/v1/courier/earnings` | `Courier` | Query: `from?: DateTimeOffset`, `to?: DateTimeOffset` | `200 OK`: `CourierEarningsDto` | Defaults to trailing 30 days (`[UtcNow - 30d, UtcNow]`) |
| `GET /api/v1/courier/offers` | `Courier` | *(none)* | `200 OK`: `IReadOnlyList<DeliveryOfferDto>` | Active `Pending` offers (`ExpiresAt > UtcNow`) |
| `POST /api/v1/courier/offers/{offerId:guid}/accept` | `Courier` | Path: `offerId: Guid` | `200 OK`: `DeliveryDto` | Acquires row lock (`SELECT ... FOR UPDATE`) on `CourierProfile`, checks `MaxConcurrentDeliveries` (`409 courier.max_concurrent_deliveries_reached`) and `MaxCashOnHandLimitEgp` (`2000 EGP` default, checking `CashOnHand + inFlightCod + offer.CodAmount`, `409 courier.cod_limit_exceeded`), claims delivery atomically (`409 delivery.already_claimed`, `409 delivery.offer_expired`), notifies losing wave couriers via `DeliveryOfferClosed`. |
| `POST /api/v1/courier/offers/{offerId:guid}/decline` | `Courier` | Path: `offerId: Guid` | `204 No Content` | Marks `Pending` offer as `Declined` |
| `GET /api/v1/courier/deliveries/active` | `Courier` | *(none)* | `200 OK` (`DeliveryDto`) or `204` / `null` when idle | Returns active assigned delivery (`Assigned`, `AtStore`, `PickedUp`, `AtCustomer`) |
| `GET /api/v1/courier/deliveries` | `Courier` | Query: `DeliveryQueryParams` (`pageIndex`, `pageSize`, `search`, `status`) | `200 OK`: `PaginationResponse<DeliveryDto>` | Terminal deliveries mask `customerPhone`, exact `deliveryAddress` -> `AreaName`, `customerLatitude/Longitude` -> `null` |
| `GET /api/v1/courier/deliveries/{deliveryId:guid}` | `Courier` | Path: `deliveryId: Guid` | `200 OK`: `DeliveryDto` | `403 delivery.forbidden`, `404 delivery.not_found` |
| `GET /api/v1/courier/settlements` | `Courier` | Query: `SettlementQueryParams` | `200 OK`: `PaginationResponse<SettlementDto>` | Automatically scoped to `PartyType = Courier`, authenticated courier `PartyId` |
| `POST /api/v1/courier/deliveries/{deliveryId:guid}/arrived-store` | `Courier` | *(empty)* | `200 OK`: `DeliveryDto` | `Assigned` -> `AtStore` (`409 delivery.invalid_transition`) |
| `POST /api/v1/courier/deliveries/{deliveryId:guid}/picked-up` | `Courier` | *(empty)* | `200 OK`: `DeliveryDto` | `Assigned` or `AtStore` -> `PickedUp`; also transitions linked `Order` `ReadyForPickup` -> `PickedUp` so customer can see the 4-digit PIN |
| `POST /api/v1/courier/deliveries/{deliveryId:guid}/arrived-customer` | `Courier` | *(empty)* | `200 OK`: `DeliveryDto` | `PickedUp` -> `AtCustomer` |
| `POST /api/v1/courier/deliveries/{deliveryId:guid}/delivered` | `Courier`<br>`pin-verify` | Body: `ConfirmDeliveryCodeDto` | `200 OK`: `DeliveryDto` | Requires `PickedUp` or `AtCustomer`. Validates exact **4-digit PIN** (`^[0-9]{4}$`, max `5` attempts -> `423 delivery.pin_locked` + dispatch alert; wrong PIN increments persisted counter `400 delivery.invalid_pin`), validates optional `codCollectedAmount == delivery.CodAmount` (`400 delivery.invalid_cod_amount`), validates `proofPhotoRef` prefix (`deliveries/...` or `/uploads/deliveries/...`, no `..` or `\`), credits `courier.CashOnHand`, marks Order & Delivery `Delivered`, triggers financial ledger entries via Outbox. |
| `POST /api/v1/courier/deliveries/{deliveryId:guid}/failed` | `Courier` | Body: `FailDeliveryDto` (`reasonCode`, `note`) | `200 OK`: `DeliveryDto` | Requires `Assigned`, `AtStore`, `PickedUp`, or `AtCustomer`; marks Order `Failed` (mapped to `CustomerUnreachable` or `CourierFault`). Customer no-shows >= `3` set `CustomerProfile.IsCodBlocked = true`. |
| `POST /api/v1/courier/media/upload` | `Courier`<br>`media-upload` | `multipart/form-data`: `file`, form field `kind` (`"delivery-proof"` [default] or `"profile-photo"`) | `201 Created`: `UploadedFileDto` | `"delivery-proof"` -> folder `deliveries`; `"profile-photo"` -> folder `courier-photos`. `400 attachment.invalid_kind` otherwise. Pass returned `storageKey` (`deliveries/xxx.jpg`) as `ProofPhotoRef`. |

#### Delivery Status State Machine (`Delivery.cs`)

```
Unassigned --(Dispatch Wave)--> Offered --(Courier Accept / Admin Assign)--> Assigned
                                                                               |
   +--(MarkPickedUp also allowed directly from Assigned)------------------------+
   v                                                                           v
AtStore --(MarkPickedUp)--> PickedUp --(MarkArrivedAtCustomer)--> AtCustomer --+--> Delivered (PIN)

Terminal / Reassign:
- Assigned / AtStore -----------------(Admin Unassign)----> Unassigned
- Non-terminal -----------------------(Order Cancelled)---> Cancelled
- Assigned / AtStore / PickedUp / AtCustomer --(Failed)---> Failed
```

---

### 4.2 SignalR Real-Time Hubs: Dispatch & Order Tracking

**SignalR Connection & Auth Rules (`WebSecurityExtensions.cs`, `WebRealtimeExtensions.cs`)**:
- Pass JWT via query string: `wss://<host>/hubs/dispatch?access_token=<jwt>` and `wss://<host>/hubs/order-tracking?access_token=<jwt>`.
- **Auto-expiry disconnect**: `CloseOnAuthenticationExpiration = true` closes active WebSocket connections cleanly when the 15-min JWT expires. Refresh the token, reconnect, and re-invoke `Join*` methods!
- **Enum serialization**: Both SignalR hubs emit PascalCase enum strings (e.g., `"status": "PickedUp"`).

#### Hub 1: `/hubs/dispatch` (`[Authorize]`)
- **Auto-joined Groups on Connect**:
  - `courier:{courierId}` (if JWT contains `courier_id` claim)
  - `admin:dispatch` (if caller holds any `AdminRoles` role)
- **Client -> Server Methods (`Hub.Invoke`)**:
  - `UpdateLocation(CourierLocationUpdateDto request)`
    - Requires `"Courier"` role, finite `latitude` `[-90, 90]`, finite `longitude` `[-180, 180]`, optional finite `heading` `[0, 360]`, optional finite `speed >= 0`.
    - **Server-side throttle**: Minimum `1 second` between location updates per `ConnectionId` (`DispatchHub.MinLocationUpdateInterval = 1s`); faster pings are silently dropped (`return`), invalid values throw `HubException`.
- **Server -> Client Events (`Hub.On`)**:
  - `"DeliveryOfferReceived"` (group `courier:{courierId}`) -> payload: `DeliveryOfferDto`
  - `"DeliveryOfferClosed"` (group `courier:{courierId}`) -> payload: `{ "offerId": "<Guid>" }` (fired when another courier accepts the delivery or the offer/order is cancelled/expired)
  - `"DispatchAlert"` (group `admin:dispatch`) -> payload: `{ "orderId": "<Guid>", "reason": "<string>" }` (admin/operations only)

#### Hub 2: `/hubs/order-tracking` (`[Authorize]`)
- **Auto-joined Group on Connect**:
  - `customer:{userId}` (using authenticated user's `NameIdentifier` / `sub`)
- **Client -> Server Methods (`Hub.Invoke`)**:
  - `JoinOrderGroup(Guid orderId)` — validates order read permission (`OrderService.GetOrderDetailsAsync`) for Customer, Store, Assigned Courier, or Admin; joins `order:{orderId}` (required to receive `CourierAssigned` and `CourierLocationUpdated`!). Throws `HubException` if forbidden.
  - `LeaveOrderGroup(Guid orderId)` — removes connection from `order:{orderId}`.
- **Server -> Client Events (`Hub.On`)**:
  - `"OrderStatusChanged"` (sent to `order:{orderId}` AND `customer:{customerId}`):
    ```json
    {
      "orderId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
      "storeId": "44444444-4444-4444-4444-444444440001",
      "status": "PickedUp",
      "estimatedDeliveryAt": "2026-12-02T12:45:00Z"
    }
    ```
  - `"CourierAssigned"` (sent **only** to `order:{orderId}` — client MUST call `JoinOrderGroup`):
    ```json
    {
      "orderId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
      "courierId": "...",
      "courierFirstName": "Ahmed",
      "maskedPhone": "+2010*****678"
    }
    ```
  - `"CourierLocationUpdated"` (sent **only** to `order:{orderId}`):
    ```json
    {
      "orderId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
      "latitude": 30.2225,
      "longitude": 31.3055,
      "recordedAt": "2026-12-02T12:30:12Z"
    }
    ```

---

## 5. Store Portal, Profile, Support, Notifications, Media & Admin Overview

### 5.1 Store Portal (`/api/v1/store-portal/*` — `StorePortalController`)

**Controller Base Policy**: `[Authorize(Policy = "VendorOrderAccess")]` (`StoreOwner`, `StoreStaff`, `AdminSuper`, `AdminOperations`).  
Endpoints marked **`VendorOwnerAccess`** exclude `StoreStaff` (returning `403 Forbidden`).

**Store Context (`TryResolveStoreId`)**:
- `StoreOwner` / `StoreStaff` JWT must carry `store_id`. Passing a different `?storeId=` query param returns `403 store.forbidden_store_scope`.
- `AdminSuper` / `AdminOperations` must pass `?storeId={guid}` if not carrying `store_id` (`403 store.context_missing`).

#### A. Orders & Store Status

| Method & Route | Policy / Rate Limit | Query / Body | Success Response | Notes & Error Codes |
| --- | --- | --- | --- | --- |
| `GET /api/v1/store-portal/dashboard` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `StoreDashboardDto` | Today's count/revenue & pending/active counts |
| `GET /api/v1/store-portal/orders` | `VendorOrderAccess` | Query: `OrderQueryParams`, `storeId?: Guid` | `200 OK`: `PaginationResponse<OrderSummaryDto>` | Scoped to resolved store |
| `GET /api/v1/store-portal/orders/{orderId:guid}` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `OrderDetailsDto` | Uses `OrderActorRole.Store` masking (`courierPhone` & `deliveryConfirmationCode` & `deliveryNotes` are `null`) |
| `POST /api/v1/store-portal/orders/{orderId:guid}/accept` | `VendorOrderAccess` | Body: `AcceptOrderDto` (`prepMinutes`: `5..180`), `storeId?: Guid` | `200 OK`: `OrderDetailsDto` | Requires `Store.Status == Active` (`403 store.not_active`) & `Order.Status == Placed` |
| `POST /api/v1/store-portal/orders/{orderId:guid}/reject` | `VendorOrderAccess` | Body: `RejectOrderDto`, `storeId?: Guid` | `200 OK`: `OrderDetailsDto` | Allowed `ReasonCode`: `StoreRejected`, `ItemsUnavailable`, `StoreTooBusy`, `AddressOutOfRange`, `Other` (`reasonText` required for `Other`). Post-commit refunds captured online payments. |
| `POST /api/v1/store-portal/orders/{orderId:guid}/preparing` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `OrderDetailsDto` | `Accepted` -> `Preparing` |
| `POST /api/v1/store-portal/orders/{orderId:guid}/ready` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `OrderDetailsDto` | `Accepted` / `Preparing` -> `ReadyForPickup`; enqueues Outbox event creating `Delivery` & Dispatch Wave 1 when `DeliveryMode == PlatformCourier` |
| `POST /api/v1/store-portal/orders/{orderId:guid}/out-for-delivery` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `OrderDetailsDto` | **Only** for `FulfilmentType == Delivery` AND `Store.DeliveryMode == SelfDelivery` (`400 order.not_self_delivery`); `ReadyForPickup` -> `PickedUp` (reveals customer's 4-digit PIN) |
| `POST /api/v1/store-portal/orders/{orderId:guid}/complete` | `VendorOrderAccess`<br>`pin-verify` | Optional Body: `CompleteStoreOrderDto?` (`confirmationCode`), `storeId?: Guid` | `200 OK`: `OrderDetailsDto` | Supports **Pickup** (`ReadyForPickup` -> `Delivered`, no PIN needed) and **SelfDelivery** (`PickedUp` -> `Delivered`, **requires** 4-digit `confirmationCode` in **JSON body** — query string is NOT accepted; `423 order.pin_locked` after 5 wrong attempts; `400 order.platform_courier_required` if PlatformCourier delivery). |
| `POST /api/v1/store-portal/pause` | `VendorOrderAccess` | Body: `PauseStoreDto`, `storeId?: Guid` | `204 No Content` | `untilTomorrow: true` pauses until `06:00` Africa/Cairo tomorrow; else clamps `durationMinutes ?? 30` to `5..720` min. Broadcasts `StoreAvailabilityChanged`. |
| `POST /api/v1/store-portal/resume` | `VendorOrderAccess` | Query: `storeId?: Guid` | `204 No Content` | Clears `PausedUntil`, sets `IsAcceptingOrders = true`, broadcasts `StoreAvailabilityChanged`. |

#### B. Settings, Opening Hours, Staff, Menu, Reviews, Media & Finance

| Method & Route | Policy / Rate Limit | Request / Query | Success Response | Notes |
| --- | --- | --- | --- | --- |
| `GET /api/v1/store-portal/settings` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `StoreDetailsDto` | Store settings & opening hours |
| `PUT /api/v1/store-portal/settings` | `VendorOwnerAccess` | Body: `UpdateStoreSettingsDto`, `storeId?: Guid` | `200 OK`: `StoreDetailsDto` | Updates store metadata, zone coverage, `busyExtraMinutes` (`0..120`); emits `StoreAvailabilityChanged` |
| `GET /api/v1/store-portal/opening-hours` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `IReadOnlyList<StoreOpeningHourDto>` | `DayOfWeek` (`"Sunday"`..`"Saturday"`), `TimeOnly` (`"HH:mm:ss"`), `crossesMidnight` |
| `PUT /api/v1/store-portal/opening-hours` | `VendorOwnerAccess` | Body: `IReadOnlyList<StoreOpeningHourDto>`, `storeId?: Guid` | `204 No Content` | Validated by `StoreOpeningHoursListValidator`: max `21` slots (`closesAt > opensAt` when `!crossesMidnight`, `closesAt < opensAt` when `crossesMidnight`) |
| `GET /api/v1/store-portal/staff` | `VendorOwnerAccess` | Query: `storeId?: Guid` | `200 OK`: `IReadOnlyList<StoreStaffDto>` | Store team list |
| `POST /api/v1/store-portal/staff` | `VendorOwnerAccess` | Body: `AddStoreStaffDto`, `storeId?: Guid` | `201 Created`: `StoreStaffDto` | `StoreRole` cannot be `Owner` (`400 store.cannot_assign_owner`); phone cannot belong to Courier/Admin/other store (`409`) |
| `DELETE /api/v1/store-portal/staff/{staffUserId:guid}` | `VendorOwnerAccess` | Query: `storeId?: Guid` | `204 No Content` | Soft-removes assignment & immediately revokes staff user's refresh/JWT tokens |
| `GET /api/v1/store-portal/menu` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `StoreMenuDto` | Sets `includeUnavailable = true` |
| `POST /api/v1/store-portal/menu/categories` | `VendorOwnerAccess` | Body: `UpsertMenuCategoryDto` | `201 Created`: `MenuCategoryDto` | Query: `storeId?: Guid` |
| `PUT /api/v1/store-portal/menu/categories/{categoryId:guid}` | `VendorOwnerAccess` | Body: `UpsertMenuCategoryDto` | `200 OK`: `MenuCategoryDto` | Query: `storeId?: Guid` |
| `DELETE /api/v1/store-portal/menu/categories/{categoryId:guid}` | `VendorOwnerAccess` | Query: `storeId?: Guid` | `204 No Content` | Soft-deletes menu category |
| `GET /api/v1/store-portal/menu/products/{productId:guid}` | `VendorOrderAccess` | Query: `storeId?: Guid` | `200 OK`: `ProductDto` | Product details & option groups |
| `POST /api/v1/store-portal/menu/products` | `VendorOwnerAccess` | Body: `UpsertProductDto` | `201 Created`: `ProductDto` | `price > 0`; if `compareAtPrice` set, must be `> price` |
| `PUT /api/v1/store-portal/menu/products/{productId:guid}` | `VendorOwnerAccess` | Body: `UpsertProductDto` | `200 OK`: `ProductDto` | Updates product |
| `DELETE /api/v1/store-portal/menu/products/{productId:guid}` | `VendorOwnerAccess` | Query: `storeId?: Guid` | `204 No Content` | Soft-deletes product |
| `PATCH /api/v1/store-portal/menu/products/{productId:guid}/availability` | `VendorOrderAccess` | Body: `ToggleProductAvailabilityDto` | `200 OK`: `ProductDto` | Emits `ProductAvailabilityChanged` SignalR event |
| `POST /api/v1/store-portal/menu/products/{productId:guid}/option-groups` | `VendorOwnerAccess` | Body: `UpsertProductOptionGroupDto` | `201 Created`: `ProductOptionGroupDto` | Creates option group + nested options |
| `PUT /api/v1/store-portal/menu/products/{productId:guid}/option-groups/{groupId:guid}` | `VendorOwnerAccess` | Body: `UpsertProductOptionGroupDto` | `200 OK`: `ProductOptionGroupDto` | Updates option group + options |
| `DELETE /api/v1/store-portal/menu/products/{productId:guid}/option-groups/{groupId:guid}` | `VendorOwnerAccess` | Query: `storeId?: Guid` | `204 No Content` | Deletes option group |
| `GET /api/v1/store-portal/reviews` | `VendorOrderAccess` | Query: `ReviewQueryParams`, `storeId?: Guid` | `200 OK`: `PaginationResponse<ReviewDto>` | Store's customer reviews |
| `POST /api/v1/store-portal/reviews/{reviewId:guid}/reply` | `VendorOwnerAccess` | Body: `ReplyReviewDto` | `200 OK`: `ReviewDto` | Posts merchant reply on review |
| `POST /api/v1/store-portal/media/upload` | `VendorOwnerAccess`<br>`media-upload` | `multipart/form-data` (`file`), max 5 MB | `201 Created`: `UploadedFileDto` | Stores sanitized image under public `catalog` folder (`url`: `/uploads/catalog/...`) |
| `GET /api/v1/store-portal/finance/ledger` | `VendorOwnerAccess` | Query: `storeId?: Guid` | `200 OK`: `IReadOnlyList<LedgerEntryDto>` | Store ledger entries (`LedgerAccountType.Store`) |
| `GET /api/v1/store-portal/finance/settlements` | `VendorOwnerAccess` | Query: `SettlementQueryParams`, `storeId?: Guid` | `200 OK`: `PaginationResponse<SettlementDto>` | Store payout settlements |
| `GET /api/v1/store-portal/finance/settlements/{settlementId:guid}` | `VendorOwnerAccess` | Query: `storeId?: Guid` | `200 OK`: `SettlementDto` | `403 store.forbidden_settlement_scope` if another party's settlement |

---

### 5.2 Profile & Support Tickets (`/api/v1/profile/*` — `ProfileController`)

All endpoints require `[Authorize]`. Available to Customer, Courier, Store, and Admin users.

| Method & Route | Rate Limit | Request | Success Response | Notes & Error Codes |
| --- | --- | --- | --- | --- |
| `GET /api/v1/profile` | `general-api` | *(none)* | `200 OK`: `ProfileDto` | `404 profile.not_found` |
| `PUT /api/v1/profile` | `general-api` | Body: `UpdateProfileDto` | `200 OK`: `ProfileDto` | `409 profile.email_already_used` |
| `GET /api/v1/profile/export` | `general-api` | *(none)* | `200 OK`: `UserDataExportDto` | GDPR data export (profile, addresses, completed order count, timestamp) |
| `DELETE /api/v1/profile` | `general-api` | *(none)* | `204 No Content` | Marks user `UserStatus.PendingDeletion`, revokes all refresh tokens, invalidates active JWTs immediately |
| `POST /api/v1/profile/password` | `auth-login` | Body: `ChangePasswordDto` | `204 No Content` | Uses `UserManager.ChangePasswordAsync` (enforces >= 8 chars + `[a-z]` + `[0-9]`; OTP-only users without password call `AddPasswordAsync`). Revokes all refresh tokens & invalidates prior JWTs immediately. Errors: `401 auth.invalid_credentials`, `400 profile.weak_password`. |
| `GET /api/v1/profile/tickets` | `general-api` | Query: `TicketQueryParams` (`pageIndex`, `pageSize`, `status`, `category`, `search`) | `200 OK`: `PaginationResponse<SupportTicketDto>` | Scoped to caller's tickets |
| `POST /api/v1/profile/tickets` | `general-api` | Body: `CreateSupportTicketDto` | `201 Created`: `SupportTicketDto` | Optional `orderId` must belong to caller as Customer, active Store staff for `order.StoreId`, **or** assigned Courier for the order's delivery (`403 support.order_forbidden`). |
| `GET /api/v1/profile/tickets/{ticketId:guid}` | `general-api` | *(none)* | `200 OK`: `SupportTicketDto` | Includes full ordered `Messages[]`; `403 support.forbidden` unless ticket owner or Admin |
| `POST /api/v1/profile/tickets/{ticketId:guid}/messages` | `general-api` | Body: `ReplySupportTicketDto` | `200 OK`: `SupportTicketDto` | Non-admin reply on a `Resolved` ticket re-opens it to `TicketStatus.Open` |
| `POST /api/v1/profile/tickets/{ticketId:guid}/close` | `general-api` | *(empty)* | `200 OK`: `SupportTicketDto` | Marks caller's ticket `TicketStatus.Closed` |

---

### 5.3 Notifications & Web Push (`/api/v1/notifications/*` — `NotificationsController`)

Requires `[Authorize]` except `GET web-push/vapid-public-key`.

| Method & Route | Auth | Request / Query | Success Response | Notes |
| --- | --- | --- | --- | --- |
| `GET /api/v1/notifications` | `[Authorize]` | Query: `NotificationQueryParams` (`pageIndex`, `pageSize`, `unreadOnly`) | `200 OK`: `PaginationResponse<NotificationDto>` | In-app notification inbox |
| `GET /api/v1/notifications/unread-count` | `[Authorize]` | *(none)* | `200 OK`: `int` | Unread count scalar |
| `POST /api/v1/notifications/{notificationId:guid}/read` | `[Authorize]` | *(empty)* | `204 No Content` | `404 notification.not_found` |
| `POST /api/v1/notifications/read-all` | `[Authorize]` | *(empty)* | `204 No Content` | Marks all unread notifications read |
| `POST /api/v1/notifications/web-push/subscribe` | `[Authorize]` | Body: `WebPushSubscriptionDto` | `204 No Content` | Browser VAPID push subscription *(mobile apps receive live events via SignalR hubs & InApp inbox)* |
| `DELETE /api/v1/notifications/web-push/unsubscribe` | `[Authorize]` | Query: `endpoint: string` | `204 No Content` | Soft-deletes push subscription |
| `GET /api/v1/notifications/web-push/vapid-public-key` | `[AllowAnonymous]` | *(none)* | `200 OK`: `{ "publicKey": "<string>" }` | Returns `503 notification.web_push_unavailable` in Prod/Staging if unconfigured |

---

### 5.4 Media & Static Uploads (`/api/v1/media/*` & `/uploads/*`)

| Endpoint / Path | Auth | Behavior & Headers |
| --- | --- | --- |
| `GET /uploads/{folder}/{fileName}` *(static files)* | Public (`wwwroot/uploads`) | Public media categories: `catalog`, `deliveries`, `banners`, `courier-photos`. Served with `X-Content-Type-Options: nosniff` and restrictive `Content-Security-Policy`. Max uploaded image: `5 MB`, `4096x4096`, `16 MP`, JPEG/PNG/WebP verified by magic bytes + decoded/EXIF-oriented/re-encoded via SkiaSharp (metadata stripped). |
| `GET /api/v1/media/private/{**storageKey}` | `[AllowAnonymous]` *(signed URL)* OR authenticated `AdminSuper`/`AdminOperations` | Serves AES-256-GCM encrypted private KYC files (`courier-kyc`, `store-kyc`). Requires valid `?exp={unixSec}&sig={hmacHex}` (15-minute validity) unless caller is an Admin ops/super user. Returns `401 storage.signature_required` / `storage.url_expired`, `403 storage.invalid_signature`, `404 storage.file_not_found`. Sets `Cache-Control: private, no-store, max-age=0`. |
| `GET /api/v1/media/signed-url` | `[Authorize(Policy = "AdminOps")]` | Query: `storageKey: string`. Returns `200 OK`: `{ "url": "/api/v1/media/private/..." }` (15-minute signed URL) or public `/uploads/...` path. |

---

### 5.5 SignalR Real-Time Hubs: Store Orders & Store Catalog

#### Hub 3: `/hubs/store-orders` (`[Authorize(Policy = "VendorAccess")]`)
- **Authorization**: `StoreOwner`, `StoreStaff`, `AdminSuper`, `AdminOperations`.
- **Auto-joined Group on Connect**: `store:{storeId}` (when JWT carries `store_id` claim).
- **Client -> Server Methods (`Hub.Invoke`)**:
  - `JoinStoreGroup(Guid storeId)` — Admins may join any non-empty `storeId`; Store users may **only** join their own JWT `store_id` (else `HubException`).
- **Server -> Client Events (`Hub.On`)**:
  - `"NewOrderReceived"` -> payload: `OrderSummaryDto`
  - `"OrderStatusChanged"` -> payload: `{ "orderId": "<Guid>", "storeId": "<Guid>", "status": "<OrderStatus>", "estimatedDeliveryAt": "<DateTimeOffset?>"}`
  - `"StoreAvailabilityChanged"` -> payload: `StoreAvailabilityChangedDto`
  - `"ProductAvailabilityChanged"` -> payload: `ProductAvailabilityChangedDto`

#### Hub 4: `/hubs/store-catalog` (`[AllowAnonymous]`)
- **Purpose**: Public menu & store availability live updates for customers browsing stores.
- **Client -> Server Methods (`Hub.Invoke`)**:
  - `JoinStore(string storeKey)` — joins `catalog-store:{normalizedKey}` (`[a-zA-Z0-9_-]`, max length `160`, **max `20` store groups per connection** `StoreCatalogHub.MaxGroupsPerConnection = 20`).
  - `LeaveStore(string storeKey)` — leaves store catalog group.
- **Server -> Client Events (`Hub.On`)**:
  - `"StoreAvailabilityChanged"` -> payload: `StoreAvailabilityChangedDto`
  - `"ProductAvailabilityChanged"` -> payload: `ProductAvailabilityChangedDto`

---

### 5.6 Admin Portal Routes Overview (`/api/v1/admin/*` — Not for Customer/Courier/Store Mobile Apps)

All routes under `/api/v1/admin` require `[Authorize(Policy = "Admin")]` plus granular policies:
- `Admin`: `GET dashboard`
- `AdminSupportAccess` (`AdminSuper`, `AdminOperations`, `AdminSupport`): `GET users`, `POST users/{targetUserId}/suspend`, `POST users/{targetUserId}/activate`, `GET orders`, `GET orders/{orderId}`, `POST orders/{orderId}/status`, `GET reviews`, `POST reviews/{reviewId}/moderate`, `GET/POST tickets/...`
- `AdminOps` (`AdminSuper`, `AdminOperations`): `GET/POST stores/.../review`, `GET/POST/PUT categories`, `GET/POST couriers/.../review`, `GET/POST deliveries/.../assign`, `GET/POST/PUT zones`, `GET/POST/PUT areas`, `GET/POST/PUT coupons`, `GET/POST/PUT/DELETE banners`, `POST notifications/broadcast`, `GET diagnostics/health`
- `AdminFinanceAccess` (`AdminSuper`, `AdminFinance`): `GET payments`, `POST payments/{paymentId}/refund` (`[OnlinePaymentsGate]`), `GET finance/ledger`, `GET/POST finance/settlements/...`, `GET finance/couriers/cash`, `POST finance/couriers/reconcile`
- `AdminSuperOnly` (`AdminSuper`): `GET/PUT settings`, `GET audit-logs`

---

## 6. Complete DTOs, Query Parameters & Enums Reference

> **JSON Wire Naming**: All DTO & QueryParam fields below show exact C# property names & types. Over JSON (`System.Text.Json` Web defaults), property names serialize in **`camelCase`** (e.g., `FullName` -> `"fullName"`, `IsDefault` -> `"isDefault"`), while enum values serialize/deserialize strictly as **exact PascalCase strings** (`"Cash"`, `"PickedUp"`).

### 6.1 Envelopes & Core Pagination / Query Parameters

- **`PaginationResponse<TData>`**: `{ pageIndex: int, pageSize: int, totalCount: int, data: IReadOnlyList<TData> }`
- **`CursorPaginationResponse<TData>`** *(shared model)*: `{ data: IReadOnlyList<TData>, nextCursor: string?, totalCount: int? }`
- **`BaseQueryParam`**:
  - `PageIndex: int = 1` *(clamped `>= 1`)*
  - `PageSize: int = 20` *(clamped `1..50`; `MaxPageSize = 50`)*
  - `Search: string?` *(trimmed; whitespace normalized to `null`)*
  - `Cursor: string?`
- **Specialized QueryParam Classes (inheriting `BaseQueryParam`)**:
  - `StoreQueryParams`: `AreaId: Guid?`, `CategoryId: Guid?`, `OpenNow: bool?`, `Sort: string?` (`"rating" | "delivery_fee" | "min_order" | "eta"`), `Status: StoreStatus?`
  - `ProductQueryParams`: `StoreId: Guid?`, `MenuCategoryId: Guid?`, `AvailableOnly: bool?`
  - `OrderQueryParams`: `Status: OrderStatus?`, `StoreId: Guid?`, `CustomerId: Guid?`, `FromDate: DateTimeOffset?`, `ToDate: DateTimeOffset?`
  - `DeliveryQueryParams`: `Status: DeliveryStatus?`, `CourierId: Guid?`
  - `ReviewQueryParams`: `StoreId: Guid?`, `Status: ReviewStatus?`, `Rating: int?`
  - `NotificationQueryParams`: `UnreadOnly: bool?`
  - `TicketQueryParams`: `Status: TicketStatus?`, `Category: TicketCategory?`, `AssignedTo: Guid?`
  - `SettlementQueryParams`: `PartyType: SettlementPartyType?`, `PartyId: Guid?`, `Status: SettlementStatus?`
  - `PaymentQueryParams`: `OrderId: Guid?`, `Status: PaymentStatus?`, `Provider: PaymentProvider?`
  - `CouponQueryParams`: `StoreId: Guid?`, `ActiveOnly: bool?`
  - `CourierQueryParams`: `Status: CourierStatus?`, `IsOnline: bool?`
  - `UserQueryParams`: `Role: UserRole?`, `Status: UserStatus?`
  - `AuditLogQueryParams`: `UserId: Guid?`, `EntityType: string?`, `Action: string?`, `FromDate: DateTimeOffset?`, `ToDate: DateTimeOffset?`

---

### 6.2 DTOs by Domain

#### Authentication, OTP & Sessions
- **`RequestOtpDto`**: `(string PhoneNumber, OtpPurpose Purpose = OtpPurpose.Login, string? CaptchaToken = null)`
- **`RequestOtpResponseDto`**: `(DateTimeOffset ExpiresAt, int CooldownSeconds)`
- **`VerifyOtpDto`**: `(string PhoneNumber, string Code, OtpPurpose Purpose = OtpPurpose.Login, string? DeviceName = null)` *(Code: 6 numeric digits)*
- **`RegisterCustomerDto`**: `(string FullName, string PhoneNumber, string Password, string OtpCode, string? Email = null, string? DeviceName = null)`
- **`ResetPasswordWithOtpDto`**: `(string PhoneNumber, string OtpCode, string NewPassword, string? DeviceName = null)`
- **`LoginRequestDto`**: `(string Identifier, string Password, string? DeviceName = null)`
- **`VerifyMfaRequestDto`**: `(string ChallengeToken, string Code, bool IsRecoveryCode = false, string? DeviceName = null)`
- **`MfaSetupResponseDto`**: `(string SharedKey, string AuthenticatorUri)`
- **`EnableMfaRequestDto`**: `(string Code)`
- **`EnableMfaResponseDto`**: `(IReadOnlyList<string> RecoveryCodes)`
- **`DisableMfaRequestDto`**: `(string CurrentPassword)`
- **`LoginResponseDto`**: `(bool RequiresMfa, string? MfaChallengeToken, AuthTokenDto? Tokens)`
- **`AuthTokenDto`**: `(string AccessToken, DateTimeOffset AccessTokenExpiresAt, Guid UserId, string FullName, PreferredLanguage PreferredLanguage, IReadOnlyList<string> Roles, Guid? StoreId = null, string? RefreshToken = null, DateTimeOffset? RefreshTokenExpiresAt = null)`
- **`RefreshTokenRequestDto`**: `(string? RefreshToken = null)`
- **`LogoutRequestDto`**: `(string? RefreshToken = null)`
- **`SessionDto`**: `(Guid Id, string? DeviceName, string? UserAgent, string? CreatedByIp, DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, bool IsCurrent)`

#### Discovery, Geography, Catalog & Store
- **`DeliveryZoneDto`**: `(Guid Id, string Name, string NameAr, decimal BaseFee, decimal? PerKmFee, decimal MinOrderAmount, decimal? FreeDeliveryThreshold, int EstimatedTravelMinutes, bool IsActive)`
- **`UpsertDeliveryZoneDto`**: `(string Name, string NameAr, decimal BaseFee, decimal? PerKmFee, decimal MinOrderAmount, decimal? FreeDeliveryThreshold, int EstimatedTravelMinutes, bool IsActive, string? PolygonGeoJson = null)`
- **`AreaDto`**: `(Guid Id, Guid ZoneId, string ZoneName, string ZoneNameAr, string Name, string NameAr, int SortOrder, bool IsActive)`
- **`UpsertAreaDto`**: `(Guid ZoneId, string Name, string NameAr, int SortOrder, bool IsActive)`
- **`StoreCategoryDto`**: `(Guid Id, string Name, string NameAr, string? IconRef, int SortOrder, bool IsActive)`
- **`UpsertStoreCategoryDto`**: `(string Name, string NameAr, string? IconRef, int SortOrder, bool IsActive)`
- **`StoreSummaryDto`**: `(Guid Id, string Slug, string Name, string NameAr, string CategoryName, string CategoryNameAr, string? LogoRef, decimal DeliveryFee, decimal MinOrderAmount, int EstimatedMinutes, decimal RatingAvg, int RatingCount, bool IsOpenNow, DeliveryMode DeliveryMode, StoreStatus Status = StoreStatus.Active)`
- **`StoreOpeningHourDto`**: `(DayOfWeek DayOfWeek, TimeOnly OpensAt, TimeOnly ClosesAt, bool CrossesMidnight)`
- **`StoreDetailsDto`**: `(Guid Id, string Slug, string Name, string NameAr, string? Description, string? DescriptionAr, Guid CategoryId, string CategoryName, string CategoryNameAr, string? LogoRef, string? CoverRef, string Phone, Guid AreaId, string AddressText, double? Latitude, double? Longitude, StoreStatus Status, bool IsAcceptingOrders, bool IsOpenNow, DateTimeOffset? PausedUntil, DeliveryMode DeliveryMode, decimal MinOrderAmount, int DefaultPrepMinutes, int BusyExtraMinutes, decimal RatingAvg, int RatingCount, IReadOnlyList<StoreOpeningHourDto> OpeningHours, IReadOnlyList<Guid>? DeliveryZoneIds = null, string? RejectionReason = null)`
- **`ApplyStoreDto`**: `(string OwnerFullName, string OwnerPhone, string OwnerPassword, string StoreName, string StoreNameAr, string? Description, string? DescriptionAr, Guid CategoryId, Guid AreaId, string AddressText, string StorePhone, double? Latitude, double? Longitude, DeliveryMode DeliveryMode, decimal MinOrderAmount, int DefaultPrepMinutes, IReadOnlyList<Guid> DeliveryZoneIds)`
- **`UpdateStoreSettingsDto`**: `(string Name, string NameAr, string? Description, string? DescriptionAr, string Phone, string AddressText, double? Latitude, double? Longitude, DeliveryMode DeliveryMode, decimal MinOrderAmount, int DefaultPrepMinutes, int BusyExtraMinutes, bool IsAcceptingOrders, string? LogoRef = null, string? CoverRef = null, IReadOnlyList<Guid>? DeliveryZoneIds = null)`
- **`PauseStoreDto`**: `(int? DurationMinutes, bool UntilTomorrow = false)`
- **`StoreStaffDto`**: `(Guid UserId, string FullName, string PhoneNumber, StoreRole StoreRole, bool IsActive)`
- **`AddStoreStaffDto`**: `(string FullName, string PhoneNumber, string Password, StoreRole StoreRole)`
- **`StoreDashboardDto`**: `(int TodayOrdersCount, decimal TodayRevenue, int PendingOrdersCount, int ActiveOrdersCount, int DefaultPrepMinutes, bool IsAcceptingOrders, DateTimeOffset? PausedUntil)`
- **`StoreAvailabilityChangedDto`**: `(Guid StoreId, string Slug, StoreStatus Status, bool IsAcceptingOrders, bool IsOpenNow, DateTimeOffset? PausedUntil, int DefaultPrepMinutes, int BusyExtraMinutes, decimal MinOrderAmount, DeliveryMode DeliveryMode, StoreSummaryDto Summary, DateTimeOffset UpdatedAt)`
- **`MenuCategoryDto`**: `(Guid Id, Guid StoreId, string Name, string NameAr, int SortOrder)`
- **`UpsertMenuCategoryDto`**: `(string Name, string NameAr, int SortOrder)`
- **`ProductOptionDto`**: `(Guid Id, string Name, string NameAr, decimal PriceDelta, bool IsAvailable, int SortOrder)`
- **`UpsertProductOptionDto`**: `(string Name, string NameAr, decimal PriceDelta, bool IsAvailable, int SortOrder)`
- **`ProductOptionGroupDto`**: `(Guid Id, string Name, string NameAr, bool IsRequired, int MinSelect, int MaxSelect, int SortOrder, IReadOnlyList<ProductOptionDto> Options)`
- **`UpsertProductOptionGroupDto`**: `(string Name, string NameAr, bool IsRequired, int MinSelect, int MaxSelect, int SortOrder, IReadOnlyList<UpsertProductOptionDto> Options)`
- **`ProductDto`**: `(Guid Id, Guid StoreId, Guid MenuCategoryId, string Name, string NameAr, string? Description, string? DescriptionAr, string? ImageRef, decimal Price, decimal? CompareAtPrice, bool IsAvailable, int? StockQuantity, string? Sku, string? Barcode, int? PrepMinutes, int SortOrder, IReadOnlyList<ProductOptionGroupDto> OptionGroups)`
- **`UpsertProductDto`**: `(Guid MenuCategoryId, string Name, string NameAr, string? Description, string? DescriptionAr, string? ImageRef, decimal Price, decimal? CompareAtPrice, bool IsAvailable, int? StockQuantity, string? Sku, string? Barcode, int? PrepMinutes, int SortOrder)`
- **`ToggleProductAvailabilityDto`**: `(bool IsAvailable, bool SoldOutUntilNextOpening = false)`
- **`ProductAvailabilityChangedDto`**: `(Guid StoreId, Guid ProductId, bool IsAvailable, DateTimeOffset UpdatedAt)`
- **`StoreMenuDto`**: `(Guid StoreId, IReadOnlyList<MenuCategoryWithProductsDto> Categories)`
- **`MenuCategoryWithProductsDto`**: `(Guid Id, string Name, string NameAr, int SortOrder, IReadOnlyList<ProductDto> Products)`
- **`BannerDto`**: `(Guid Id, string Title, string TitleAr, string ImageRef, BannerTargetType TargetType, Guid? TargetId, string? TargetUrl, DateTimeOffset StartsAt, DateTimeOffset EndsAt, int SortOrder, bool IsActive)`
- **`UpsertBannerDto`**: `(string Title, string TitleAr, string ImageRef, BannerTargetType TargetType, Guid? TargetId, string? TargetUrl, DateTimeOffset StartsAt, DateTimeOffset EndsAt, int SortOrder, bool IsActive)`

#### Addresses, Cart, Promotions, Orders & Payments
- **`AddressDto`**: `(Guid Id, string Label, Guid AreaId, string AreaName, string AreaNameAr, Guid ZoneId, string Description, string? Building, string? Floor, string? Apartment, double? Latitude, double? Longitude, string ContactPhone, string? Notes, bool IsDefault)`
- **`CreateAddressDto`**: `(string Label, Guid AreaId, string Description, string? Building, string? Floor, string? Apartment, double? Latitude, double? Longitude, string ContactPhone, string? Notes, bool IsDefault = false)`
- **`UpdateAddressDto`**: `(string Label, Guid AreaId, string Description, string? Building, string? Floor, string? Apartment, double? Latitude, double? Longitude, string ContactPhone, string? Notes, bool IsDefault)`
- **`CartItemOptionDto`**: `(Guid ProductOptionId, string GroupName, string GroupNameAr, string OptionName, string OptionNameAr, decimal PriceDelta)`
- **`CartItemDto`**: `(Guid Id, Guid ProductId, string ProductName, string ProductNameAr, string? ImageRef, decimal BaseUnitPrice, int Quantity, decimal LineTotal, string? Note, bool IsAvailable, IReadOnlyList<CartItemOptionDto> SelectedOptions)`
- **`CartDto`**: `(Guid Id, Guid StoreId, string StoreName, string StoreNameAr, decimal ItemsSubtotal, IReadOnlyList<CartItemDto> Items)`
- **`UpsertCartItemDto`**: `(Guid ProductId, int Quantity, string? Note, IReadOnlyList<Guid> SelectedOptionIds, bool ReplaceCartIfDifferentStore = false)`
- **`CartQuoteRequestDto`**: `(Guid? AddressId, FulfilmentType FulfilmentType = FulfilmentType.Delivery, PaymentMethod PaymentMethod = PaymentMethod.Cash, string? CouponCode = null)`
- **`QuoteViolationDto`**: `(string Code, string Message, Guid? ProductId = null)`
- **`CartQuoteResponseDto`**: `(bool IsValid, decimal Subtotal, decimal DeliveryFee, decimal ServiceFee, decimal TaxAmount, decimal DiscountAmount, decimal CashRounding, decimal Total, string Currency, int EstimatedMinutes, bool CouponApplied, string? AppliedCouponCode, IReadOnlyList<QuoteViolationDto> Violations)`
- **`CouponValidationDto`**: `(bool IsValid, string Code, decimal DiscountAmount, string? FailureReason = null, CouponType? CouponType = null)`
- **`ValidateCouponRequestDto`**: `(Guid StoreId, decimal Subtotal, decimal DeliveryFee, string Code)`
- **`CouponDto`** *(Admin)*: `(Guid Id, string Code, CouponType Type, decimal Value, decimal? MaxDiscount, decimal? MinOrderAmount, DateTimeOffset StartsAt, DateTimeOffset EndsAt, int? UsageLimitTotal, int? UsageLimitPerUser, Guid? StoreId, string? StoreName, CouponFundingSource FundedBy, bool IsActive)`
- **`UpsertCouponDto`** *(Admin)*: `(string Code, CouponType Type, decimal Value, decimal? MaxDiscount, decimal? MinOrderAmount, DateTimeOffset StartsAt, DateTimeOffset EndsAt, int? UsageLimitTotal, int? UsageLimitPerUser, Guid? StoreId, CouponFundingSource FundedBy, bool IsActive)`
- **`PlaceOrderRequestDto`**: `(Guid? AddressId, FulfilmentType FulfilmentType = FulfilmentType.Delivery, PaymentMethod PaymentMethod = PaymentMethod.Cash, string? CouponCode = null, string? CustomerNote = null, bool LeaveAtDoor = false, Guid? IdempotencyKey = null)`
- **`AcceptOrderDto`**: `(int PrepMinutes)` *(5..180)*
- **`CompleteStoreOrderDto`**: `(string? ConfirmationCode = null)` *(JSON body only)*
- **`RejectOrderDto`**: `(CancelReasonCode ReasonCode, string? ReasonText)`
- **`CancelOrderDto`**: `(CancelReasonCode ReasonCode, string? ReasonText)`
- **`AdminChangeOrderStatusDto`**: `(OrderStatus NewStatus, CancelReasonCode? ReasonCode, string ReasonText)`
- **`OrderItemOptionDto`**: `(string GroupName, string GroupNameAr, string OptionName, string OptionNameAr, decimal PriceDelta)`
- **`OrderItemDto`**: `(Guid Id, Guid? ProductId, string ProductName, string ProductNameAr, decimal UnitPrice, int Quantity, decimal LineTotal, string? Note, IReadOnlyList<OrderItemOptionDto> Options)`
- **`OrderStatusHistoryDto`**: `(OrderStatus FromStatus, OrderStatus ToStatus, OrderActorRole ActorRole, CancelReasonCode? ReasonCode, string? ReasonText, DateTimeOffset At)`
- **`OrderSummaryDto`**: `(Guid Id, string OrderNumber, Guid StoreId, string StoreName, string StoreNameAr, OrderStatus Status, PaymentMethod PaymentMethod, PaymentStatus PaymentStatus, FulfilmentType FulfilmentType, decimal Total, string Currency, int ItemCount, DateTimeOffset PlacedAt, DateTimeOffset? EstimatedDeliveryAt)`
- **`OrderDetailsDto`**: `(Guid Id, string OrderNumber, Guid CustomerId, Guid StoreId, string StoreName, string StoreNameAr, OrderStatus Status, PaymentMethod PaymentMethod, PaymentStatus PaymentStatus, FulfilmentType FulfilmentType, decimal Subtotal, decimal DeliveryFee, decimal ServiceFee, decimal TaxAmount, decimal DiscountAmount, decimal CashRounding, decimal Total, string Currency, string? CustomerNote, bool LeaveAtDoor, string CustomerName, string CustomerPhone, string? AddressLabel, string? AreaName, string? AddressDescription, string? Building, string? Floor, string? Apartment, string? DeliveryNotes, DateTimeOffset? EstimatedReadyAt, DateTimeOffset? EstimatedDeliveryAt, DateTimeOffset PlacedAt, DateTimeOffset? AcceptedAt, DateTimeOffset? DeliveredAt, DateTimeOffset? CancelledAt, CancelReasonCode? CancelReasonCode, string? CancelReasonText, string? CourierFirstName, string? CourierPhone, string? DeliveryConfirmationCode, IReadOnlyList<OrderItemDto> Items, IReadOnlyList<OrderStatusHistoryDto> History)`
- **`InitiatePaymentResponseDto`**: `(Guid PaymentId, Guid OrderId, PaymentProvider Provider, string RedirectUrl, string? ClientSecret, DateTimeOffset ExpiresAt)`
- **`PaymentDto`**: `(Guid Id, Guid OrderId, PaymentMethod Method, PaymentProvider Provider, string? ProviderOrderId, string? ProviderTransactionId, decimal Amount, string Currency, PaymentStatus Status, string? FailureCode, DateTimeOffset InitiatedAt, DateTimeOffset? CompletedAt, decimal TotalRefunded, decimal RemainingRefundable)`
- **`RefundRequestDto`**: `(decimal Amount, string ReasonCode)`
- **`RefundDto`**: `(Guid Id, Guid PaymentId, decimal Amount, string ReasonCode, RefundStatus Status, string? ProviderRefundId, Guid RequestedBy, DateTimeOffset RequestedAt, DateTimeOffset? CompletedAt)`
- **`WebhookProcessResultDto`**: `(bool Accepted, bool AlreadyProcessed, string EventId, Guid? OrderId, PaymentStatus? ResultingStatus)`

#### Courier, Delivery & Finance
- **`ApplyCourierDto`**: `(string FullName, string PhoneNumber, string Password, VehicleType VehicleType, string NationalIdImageRef, string? PhotoRef = null, string? LicensePlate = null, Guid? AreaId = null)`
- **`CourierProfileDto`**: `(Guid Id, Guid UserId, string FullName, string PhoneNumber, CourierStatus Status, VehicleType VehicleType, string? PhotoRef, bool IsOnline, double? LastLat, double? LastLng, DateTimeOffset? LastLocationAt, int MaxConcurrentDeliveries, decimal CashOnHand, decimal RatingAvg, int RatingCount, DateTimeOffset? LastDeliveredAt, string? RejectionReason, string? LicensePlate = null, Guid? AreaId = null)`
- **`ToggleCourierOnlineDto`**: `(bool IsOnline)`
- **`UpdateCourierProfileDto`**: `(VehicleType VehicleType, string? PhotoRef = null, string? LicensePlate = null, Guid? AreaId = null)`
- **`CourierLocationUpdateDto`**: `(double Latitude, double Longitude, double? Heading = null, double? Speed = null, DateTimeOffset? RecordedAt = null)`
- **`CourierEarningsDto`**: `(int CompletedDeliveriesCount, decimal TotalPayouts, decimal PendingSettlementAmount, decimal CashOnHand, DateTimeOffset PeriodStart, DateTimeOffset PeriodEnd)`
- **`CourierCashSummaryDto`**: `(Guid CourierId, string CourierName, decimal CashOnHand, int UnreconciledCashOrdersCount, DateTimeOffset? LastReconciledAt)`
- **`DeliveryDto`**: `(Guid Id, Guid OrderId, string OrderNumber, Guid? CourierId, string? CourierName, string? CourierPhone, DeliveryStatus Status, double DistanceKm, decimal CourierPayout, decimal CodAmount, decimal? CodCollectedAmount, DateTimeOffset? AssignedAt, DateTimeOffset? ArrivedStoreAt, DateTimeOffset? PickedUpAt, DateTimeOffset? ArrivedCustomerAt, DateTimeOffset? DeliveredAt, DateTimeOffset? FailedAt, DeliveryFailureReason? FailureReasonCode, string? FailureNote, string? ProofPhotoRef, string? StoreName = null, string? StoreNameAr = null, string? StoreAddress = null, string? StorePhone = null, string? CustomerName = null, string? CustomerPhone = null, string? AreaName = null, string? DeliveryAddress = null, double? StoreLatitude = null, double? StoreLongitude = null, double? CustomerLatitude = null, double? CustomerLongitude = null)`
- **`DeliveryOfferDto`**: `(Guid OfferId, Guid DeliveryId, Guid OrderId, string OrderNumber, Guid StoreId, string StoreName, string StoreNameAr, string StoreAddress, double? StoreLatitude, double? StoreLongitude, string AreaName, string DeliveryAddressSummary, double EstimatedDistanceKm, decimal CourierPayout, decimal CodAmount, int Wave, DateTimeOffset OfferedAt, DateTimeOffset ExpiresAt, DeliveryOfferResponse Response)`
- **`FailDeliveryDto`**: `(DeliveryFailureReason ReasonCode, string? Note)`
- **`ConfirmDeliveryCodeDto`**: `(string Code, decimal? CodCollectedAmount, string? ProofPhotoRef = null)`
- **`LedgerEntryDto`**: `(Guid Id, LedgerAccountType AccountType, Guid? AccountId, Guid? OrderId, Guid? DeliveryId, Guid? PaymentId, LedgerEntryKind Kind, LedgerDirection Direction, decimal Amount, string Description, Guid? SettlementId, DateTimeOffset CreatedAt)`
- **`SettlementLineDto`**: `(Guid Id, Guid? OrderId, Guid LedgerEntryId, decimal Amount)`
- **`SettlementDto`**: `(Guid Id, SettlementPartyType PartyType, Guid PartyId, string PartyName, DateTimeOffset PeriodStart, DateTimeOffset PeriodEnd, decimal GrossAmount, decimal CommissionAmount, decimal AdjustmentsAmount, decimal NetAmount, SettlementStatus Status, DateTimeOffset? PaidAt, string? PaymentReference, Guid? ApprovedBy, DateTimeOffset CreatedAt, IReadOnlyList<SettlementLineDto> Lines)`
- **`GenerateSettlementsRequestDto`**: `(SettlementPartyType? PartyType, Guid? PartyId, DateTimeOffset PeriodStart, DateTimeOffset PeriodEnd)`
- **`MarkSettlementPaidDto`**: `(string PaymentReference)`
- **`ReconcileCourierCashDto`**: `(Guid CourierId, decimal AmountReceived, string ReceiptReference, string? Note = null)`

#### Profile, Reviews, Support, Notifications & Media
- **`ProfileDto`**: `(Guid Id, string PhoneNumber, string FullName, string? Email, PreferredLanguage PreferredLanguage, UserStatus Status, IReadOnlyList<string> Roles)`
- **`UpdateProfileDto`**: `(string FullName, string? Email, PreferredLanguage PreferredLanguage)`
- **`ChangePasswordDto`**: `(string CurrentPassword, string NewPassword)`
- **`UserDataExportDto`**: `(ProfileDto Profile, IReadOnlyList<AddressDto> Addresses, int CompletedOrdersCount, DateTimeOffset ExportedAt)`
- **`ReviewDto`**: `(Guid Id, Guid OrderId, Guid CustomerId, string CustomerFirstName, Guid StoreId, string StoreName, Guid? CourierId, int StoreRating, int? CourierRating, string? Comment, ReviewStatus Status, string? StoreReply, DateTimeOffset? StoreRepliedAt, DateTimeOffset CreatedAt)`
- **`CreateReviewDto`**: `(int StoreRating, int? CourierRating, string? Comment)`
- **`ReplyReviewDto`**: `(string Reply)`
- **`ModerateReviewDto`**: `(ReviewStatus Status, string? Reason = null)`
- **`SupportMessageDto`**: `(Guid Id, Guid TicketId, Guid SenderUserId, string SenderName, string Body, string? AttachmentRef, DateTimeOffset CreatedAt)`
- **`SupportTicketDto`**: `(Guid Id, Guid UserId, string UserName, Guid? OrderId, TicketCategory Category, string Subject, TicketStatus Status, Guid? AssignedTo, DateTimeOffset CreatedAt, DateTimeOffset? UpdatedAt, IReadOnlyList<SupportMessageDto> Messages)`
- **`CreateSupportTicketDto`**: `(Guid? OrderId, TicketCategory Category, string Subject, string InitialMessage, string? AttachmentRef = null)`
- **`ReplySupportTicketDto`**: `(string Body, string? AttachmentRef = null, TicketStatus? NewStatus = null)`
- **`UpdateTicketStatusDto`**: `(TicketStatus Status)`
- **`NotificationDto`**: `(Guid Id, NotificationType Type, string Title, string Body, string? DataJson, NotificationChannelFlags Channels, bool IsRead, DateTimeOffset? ReadAt, DateTimeOffset CreatedAt)`
- **`WebPushSubscriptionDto`**: `(string Endpoint, string P256dh, string Auth, string? UserAgent = null)`
- **`BroadcastNotificationDto`**: `(UserRole? TargetRole, string Title, string Body, NotificationChannelFlags Channels, string? DataJson = null)`
- **`UploadedFileDto`**: `(string StorageKey, string FileName, string ContentType, long SizeBytes, string? PublicUrl = null)`
  - `MediaStorageFolders`: Public (`"catalog"`, `"deliveries"`, `"banners"`, `"courier-photos"`); Private Encrypted KYC (`"courier-kyc"`, `"store-kyc"`).

#### Admin DTOs
- **`AdminUserDto`**: `(Guid Id, string FullName, string PhoneNumber, string? Email, UserStatus Status, IReadOnlyList<string> Roles, DateTimeOffset CreatedAt, DateTimeOffset? LastLoginAt)`
- **`SuspendUserDto`**: `(string Reason)`
- **`ReviewApplicationDto`**: `(bool Approved, string? RejectionReason = null, decimal? CommissionRateOverride = null)`
- **`AssignCourierRequestDto`**: `(Guid CourierId, string Reason)`
- **`SystemSettingDto`**: `(string Key, string Value, string Type, string? Description)`
- **`AuditLogDto`**: `(Guid Id, Guid? UserId, string Role, string Action, string EntityType, string EntityId, string? OldValuesJson, string? NewValuesJson, string? IpAddress, string? CorrelationId, DateTimeOffset At)`
- **`PlatformDashboardDto`**: `(int TodayOrdersCount, decimal TodayGmv, int ActiveOrdersCount, int DelayedOrdersCount, int PendingStoreApplications, int PendingCourierApplications, int OnlineCouriersCount, int OpenSupportTicketsCount)`

---

### 6.3 Complete Enums & Role Constants Reference

> **Important**: All JSON requests/responses and query parameters MUST use the **exact PascalCase member names** below. Integer ordinals are listed only for internal schema mapping and are rejected (`allowIntegerValues: false`) on JSON APIs.

| Enum Name | Exact Wire Members (`Member = Value`) |
| --- | --- |
| **`UserRole`** | `Customer = 0`, `StoreOwner = 1`, `StoreStaff = 2`, `Courier = 3`, `AdminSuper = 4`, `AdminOperations = 5`, `AdminFinance = 6`, `AdminSupport = 7` |
| **`RoleNames` (JWT strings)** | `"Customer"`, `"StoreOwner"`, `"StoreStaff"`, `"Courier"`, `"AdminSuper"`, `"AdminOperations"`, `"AdminFinance"`, `"AdminSupport"` |
| **`UserStatus`** | `Active = 0`, `Suspended = 1`, `PendingDeletion = 2`, `Deleted = 3` |
| **`PreferredLanguage`** | `Ar = 0`, `En = 1` |
| **`OtpPurpose`** | `Login = 0`, `PhoneChange = 1`, `SensitiveAction = 2`, `Register = 3`, `PasswordReset = 4`, `MfaChallenge = 5` *(MfaChallenge rejected on `/auth/otp/*`)* |
| **`StoreStatus`** | `Pending = 0`, `Active = 1`, `Suspended = 2`, `Closed = 3`, `Rejected = 4` |
| **`StoreRole`** | `Owner = 0`, `Manager = 1`, `OrderHandler = 2` *(`Owner` disallowed on `POST /store-portal/staff`)* |
| **`DeliveryMode`** | `PlatformCourier = 0`, `SelfDelivery = 1`, `PickupOnly = 2` |
| **`FulfilmentType`** | `Delivery = 0`, `Pickup = 1` |
| **`OrderStatus`** | `PendingPayment = 0`, `Placed = 1`, `Accepted = 2`, `Preparing = 3`, `ReadyForPickup = 4`, `PickedUp = 5`, `Delivered = 6`, `Rejected = 7`, `Cancelled = 8`, `Failed = 9` |
| **`OrderActorRole`** | `Customer = 0`, `Store = 1`, `Courier = 2`, `Admin = 3`, `System = 4` |
| **`CancelReasonCode`** | `CustomerChangedMind = 0`, `StoreTimeout = 1`, `StoreRejected = 2`, `ItemsUnavailable = 3`, `StoreTooBusy = 4`, `AddressOutOfRange = 5`, `CustomerUnreachable = 6`, `CourierFault = 7`, `PaymentTimeout = 8`, `DuplicateOrder = 9`, `FraudSuspected = 10`, `AdminIntervention = 11`, `Other = 12` |
| **`PaymentMethod`** | `Cash = 0`, `Card = 1`, `Wallet = 2` *(Card/Wallet gated by `OnlinePaymentsEnabled`)* |
| **`PaymentProvider`** | `Cash = 0`, `Paymob = 1`, `Fawry = 2` |
| **`PaymentStatus`** | `Unpaid = 0`, `Pending = 1`, `Authorized = 2`, `Captured = 3`, `Paid = 4`, `Failed = 5`, `Cancelled = 6`, `Refunded = 7`, `PartiallyRefunded = 8` |
| **`RefundStatus`** | `Pending = 0`, `Completed = 1`, `Failed = 2`, `Rejected = 3` |
| **`CourierStatus`** | `Pending = 0`, `Approved = 1`, `Suspended = 2`, `Rejected = 3` |
| **`VehicleType`** | `Bicycle = 0`, `Motorcycle = 1`, `Scooter = 2`, `Car = 3`, `OnFoot = 4` |
| **`DeliveryStatus`** | `Unassigned = 0`, `Offered = 1`, `Assigned = 2`, `AtStore = 3`, `PickedUp = 4`, `AtCustomer = 5`, `Delivered = 6`, `Failed = 7`, `Cancelled = 8` |
| **`DeliveryOfferResponse`** | `Pending = 0`, `Accepted = 1`, `Declined = 2`, `Expired = 3`, `Cancelled = 4` |
| **`DeliveryFailureReason`** | `CustomerUnreachable = 0`, `WrongAddress = 1`, `CustomerRefused = 2`, `StoreDelay = 3`, `ItemDamaged = 4`, `VehicleBreakdown = 5`, `Other = 6` |
| **`ReviewStatus`** | `Visible = 0`, `Hidden = 1`, `Flagged = 2` |
| **`TicketCategory`** | `MissingItem = 0`, `WrongItem = 1`, `LateDelivery = 2`, `QualityIssue = 3`, `CourierBehavior = 4`, `PaymentIssue = 5`, `AccountIssue = 6`, `Other = 7` |
| **`TicketStatus`** | `Open = 0`, `InProgress = 1`, `Resolved = 2`, `Closed = 3` |
| **`BannerTargetType`** | `None = 0`, `Store = 1`, `Category = 2`, `Coupon = 3`, `ExternalUrl = 4` |
| **`CouponType`** | `Percent = 0`, `Fixed = 1`, `FreeDelivery = 2` |
| **`CouponFundingSource`** | `Platform = 0`, `Store = 1` |
| **`NotificationType`** | `OrderPlaced = 0`, `OrderAccepted = 1`, `OrderRejected = 2`, `OrderPreparing = 3`, `OrderReady = 4`, `OrderPickedUp = 5`, `OrderDelivered = 6`, `OrderCancelled = 7`, `DeliveryOffer = 8`, `AccountApproval = 9`, `SettlementReady = 10`, `SupportReply = 11`, `SystemBroadcast = 12` |
| **`NotificationChannelFlags`** (`[Flags]`) | `None = 0`, `InApp = 1`, `WebPush = 2`, `Sms = 4`, `Email = 8` |
| **`LedgerAccountType`** | `Store = 0`, `Courier = 1`, `Platform = 2`, `Customer = 3` |
| **`LedgerDirection`** | `Debit = 0`, `Credit = 1` |
| **`LedgerEntryKind`** | `OrderRevenue = 0`, `Commission = 1`, `CourierPayout = 2`, `CashCollected = 3`, `Refund = 4`, `Adjustment = 5`, `Settlement = 6`, `Discount = 7` |
| **`SettlementPartyType`** | `Store = 0`, `Courier = 1` |
| **`SettlementStatus`** | `Draft = 0`, `Approved = 1`, `Paid = 2` |
| **`DayOfWeek`** (`System.DayOfWeek`) | `Sunday = 0`, `Monday = 1`, `Tuesday = 2`, `Wednesday = 3`, `Thursday = 4`, `Friday = 5`, `Saturday = 6` |

---

## 7. Mobile Integration Checklist & Known Caveats

### 7.1 Serialization & Error Parsing
1. **Strict String Enums Only (`allowIntegerValues: false`)**: Both REST JSON and SignalR reject integer enum values (`0`, `1`). Serialize and query-bind **exact PascalCase names** (`"Cash"`, `"PlatformCourier"`, `"PickedUp"`, `"CustomerChangedMind"`).
2. **Raw DTOs, Not `ApiResponse<T>`**: Controllers return raw DTOs directly on `200`/`201` and empty `204 No Content` on void actions. Ignore the unused `ApiResponse<T>` class in `Nawly.Shared`.
3. **Nullable GET Endpoints (`204` vs `200 null`)**: `GET /api/v1/cart` and `GET /api/v1/courier/deliveries/active` call `Ok(null)` when empty, which ASP.NET Core outputs as `204 No Content` (empty body). Always treat HTTP `204` on those two GETs as `null` without calling `JSON.parse` on an empty response.
4. **Normalize Error Parsing Across 3 `ProblemDetails` Shapes**:
   - Read machine code via `problem.code || problem.title`.
   - Read trace ID via `problem.traceId || problem.correlationId`.
   - Handle `problem.errors` as either a **field map** (`Record<string, string[]>` from `ValidationActionFilter` when `code == "common.validation_failed"`) OR a **flat string array** (`string[]` from `GlobalExceptionMiddleware`).

### 7.2 Auth, Refresh Tokens & Security Pitfalls
5. **Single-Flight Mutex on `POST /api/v1/auth/token/refresh`**: Refresh tokens rotate atomically inside PostgreSQL transactions; reusing an already-rotated token triggers **immediate family-wide session revocation** (`401 auth.refresh_token_reused`). When multiple API calls fail `401` simultaneously, execute exactly **one** refresh request and replay queued requests with the new token. Notice also that `/token/refresh` returns **`AuthTokenDto` directly**, not `LoginResponseDto`.
6. **Do Not Use `mfaChallengeToken` as Bearer Token**: `mfaChallengeToken` (`requiresMfa == true`) has audience `{Audience}.mfa` and `mfa_challenge: "true"` and will be rejected on all REST endpoints and SignalR hubs (`401`). Exchange it via `POST /api/v1/auth/mfa/verify` (max `3` wrong attempts).
7. **Egyptian Mobile Validation (`+2010/11/12/15xxxxxxxx`)**: Only Egyptian prefixes `010`, `011`, `012`, `015` (+ 8 digits) are valid. Server normalizes `"010..."`, `"+2010..."`, `"2010..."`, `"002010..."` to `+2010...`.
8. **Admin SMS OTP Login Is Silently Blocked**: Calling `POST /api/v1/auth/otp/request` (`Purpose: "Login"`) for any `Admin*` phone returns a decoy `200 OK` without dispatching an SMS, and `verify` fails with `401`.
9. **Password Strength Enforcement on Self-Service**: Registration, password reset, and `POST /api/v1/profile/password` require min `8` characters containing at least one lowercase English letter `[a-z]` and one digit `[0-9]`. Changing/resetting password revokes all active sessions immediately.

### 7.3 Checkout, Cart, COD & Delivery PIN Rules
10. **Mandatory `Idempotency-Key` GUIDs**:
    - `POST /api/v1/orders`: Accepts `Idempotency-Key` HTTP header **or** `PlaceOrderRequestDto.idempotencyKey` (both non-empty GUID); header takes precedence.
    - `POST /api/v1/payments/orders/{orderId}/initiate`: Requires `Idempotency-Key` **HTTP header only** (no request body).
11. **`POST /api/v1/cart/items` Is Additive, Not Replace**: Sending `{ productId, quantity: 2 }` when the same item + note + option set is already in the cart sets quantity to **`existing + 2`** (capped at `99`). To implement a `+`/`-` stepper or absolute edit in mobile UI, either track/remove via `DELETE /api/v1/cart/items/{cartItemId}` and re-add the desired total, or clear & rebuild. Switch-store conflicts return `409 cart.different_store` unless `replaceCartIfDifferentStore: true`.
12. **Phase 1 Online Payments Disabled (`503`)**: By default (`Payments:OnlinePaymentsEnabled = false`), only `PaymentMethod.Cash` is enabled; `/api/v1/payments/orders/{orderId}/initiate` returns **`503 payment.online_disabled`**. Treat `503` gracefully and do not offer `Card`/`Wallet` at checkout unless server config/quote confirms availability.
13. **COD Caps & Automatic COD Blocking**:
    - Accounts with `< 3` completed deliveries are limited to `300 EGP` Cash orders (`checkout.cod_limit_exceeded` / `422 order.cod_limit_exceeded`).
    - Reaching `>= 3` courier-reported `CustomerUnreachable` no-shows permanently sets `IsCodBlocked = true` (`403 order.cod_blocked`).
14. **Delivery Confirmation Code (`deliveryConfirmationCode`) Exposure**:
    - Generated only for `FulfilmentType.Delivery` orders.
    - Exposed **only** in Customer `GET /api/v1/orders/{orderId}` responses while `status == "PickedUp"` and non-terminal (`null` in `ReadyForPickup`, `Delivered`, or for Store/Courier/Admin callers).
    - **5-Attempt PIN Lockout (`423 Locked`)**: Entering the wrong 4-digit code 5 times on `POST /api/v1/courier/deliveries/{deliveryId}/delivered` or `POST /api/v1/store-portal/orders/{orderId}/complete` returns **`423 delivery.pin_locked` / `order.pin_locked`**, emits a `DispatchAlert`, and blocks completion until ops intervenes. Note `pin-verify` rate limit also restricts retries to `5 / 5 min` per user+order/delivery in Prod/Staging.
    - Store `CompleteOrder` accepts `confirmationCode` in **JSON body only** (`CompleteStoreOrderDto`) — never send PINs in query strings!

### 7.4 Courier, Media & Real-Time SignalR
15. **Courier `ProofPhotoRef` Prefix Whitelist**: When completing a delivery (`ConfirmDeliveryCodeDto`), `proofPhotoRef` must start with `deliveries/` or `/uploads/deliveries/` (matching the `storageKey` or `publicUrl` returned by `POST /api/v1/courier/media/upload` with `kind="delivery-proof"`) and contain no `..` or `\`.
16. **Location Streaming Ranges & Server Throttling**:
    - `DispatchHub.UpdateLocation` drops pings faster than **1 per second per connection** silently, and throws `HubException` on out-of-range/NaN `latitude` (`[-90, 90]`), `longitude` (`[-180, 180]`), `heading` (`[0, 360]`), or `speed` (`>= 0`).
    - `POST /api/v1/courier/location` ignores client `recordedAt` for dispatch freshness (uses server UTC) and persists GPS history rows at most once per `30s` while still pushing live SignalR coordinates immediately.
17. **SignalR Reconnect & Group Re-Join Protocol**:
    - Because `CloseOnAuthenticationExpiration = true`, expired 15-min JWTs terminate SignalR sockets. After refreshing JWT:
      1. Rebuild or update `?access_token=<newJwt>` via `accessTokenFactory`.
      2. Re-invoke **`JoinOrderGroup(orderId)`** on `/hubs/order-tracking` (mandatory to receive `CourierAssigned` & `CourierLocationUpdated` — only `OrderStatusChanged` is pushed to auto-joined `customer:{userId}`), **`JoinStoreGroup(storeId)`** on `/hubs/store-orders`, and **`JoinStore(storeKey)`** (max `20` per connection) on `/hubs/store-catalog`.
18. **Private Encrypted KYC Media Expiration & Image Sanitization**:
    - KYC uploads (`/api/v1/courier/apply/upload`) accept JPEG/PNG/WebP `<= 5 MB` and `<= 4096x4096` (`<= 16 MP`), are re-encoded via SkiaSharp (EXIF stripped, orientation baked in), and return a **signed private URL valid for 15 minutes** (`401 storage.url_expired` afterward) served with `Cache-Control: private, no-store`. Persist `storageKey` (`courier-kyc/...`), not the temporary signed URL, when submitting `ApplyCourierDto`.
19. **Optimistic Concurrency Retries (`409 common.concurrency_conflict` / `409 payment.concurrent_refund_conflict`)**:
    - Critical aggregates (`Order`, `Delivery`, `Cart`, `Store`, `Product`, `Payment`, `CourierProfile`) carry PostgreSQL `xmin` concurrency tokens. On `409`, re-fetch latest server state before letting the user retry.
