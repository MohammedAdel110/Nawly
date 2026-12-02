import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, finalize, firstValueFrom, map, of, shareReplay, tap, throwError } from 'rxjs';
import {
  ADMIN_ROLES,
  AuthTokenDto,
  LoginRequestDto,
  LoginResponseDto,
  MfaVerifyRequestDto,
  OtpChallengeResponseDto,
  ProfileDto,
  RegisterCustomerDto,
  RequestOtpDto,
  ResetPasswordWithOtpDto,
  RoleName,
  STORE_ROLES,
  SessionDto,
  UpdateProfileDto,
  UserDataExportDto,
  VerifyOtpDto,
} from '../models/api.models';
import { I18nService } from '../i18n/i18n.service';

const AUTH_STORAGE_KEY = 'nawly.auth.session.v1';
const MFA_STATE_KEY = 'nawly.auth.mfa.pending.v1';

export interface PendingMfaContext {
  challengeToken: string;
  source: 'customer' | 'staff';
  displayTarget: string;
  returnUrl?: string | null;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);

  private readonly sessionSignal = signal<AuthTokenDto | null>(this.readStoredSession());
  private readonly pendingMfaSignal = signal<PendingMfaContext | null>(this.readPendingMfa());
  private refreshInFlight$: Observable<AuthTokenDto> | null = null;

  readonly session = this.sessionSignal.asReadonly();
  readonly pendingMfa = this.pendingMfaSignal.asReadonly();

  readonly isAuthenticated = computed(() => {
    const s = this.sessionSignal();
    return Boolean(s?.accessToken);
  });

  readonly roles = computed<RoleName[]>(() => this.sessionSignal()?.roles ?? []);

  readonly isCustomerOnly = computed(() => {
    const roles = this.roles();
    return roles.includes('Customer') && !this.hasAnyStaffRole(roles);
  });

  readonly isStoreUser = computed(() => this.hasAnyRole(STORE_ROLES));
  readonly isCourier = computed(() => this.roles().includes('Courier'));
  readonly isAdmin = computed(() => this.hasAnyRole(ADMIN_ROLES));

  requestOtp(dto: RequestOtpDto): Observable<OtpChallengeResponseDto> {
    return this.http.post<OtpChallengeResponseDto>('/api/v1/auth/otp/request', dto);
  }

  verifyOtp(dto: VerifyOtpDto): Observable<LoginResponseDto> {
    return this.http
      .post<LoginResponseDto>('/api/v1/auth/otp/verify', dto, { withCredentials: true })
      .pipe(
        tap((res) => {
          if (!res.requiresMfa && res.tokens) {
            this.setSession(res.tokens);
            this.clearPendingMfa();
          }
        }),
      );
  }

  loginWithPassword(dto: LoginRequestDto, rememberMe = true): Observable<LoginResponseDto> {
    return this.http
      .post<LoginResponseDto>('/api/v1/auth/login/password', dto, { withCredentials: true })
      .pipe(
        tap((res) => {
          if (!res.requiresMfa && res.tokens) {
            this.setSession(res.tokens, rememberMe);
            this.clearPendingMfa();
          }
        }),
      );
  }

  registerCustomer(dto: RegisterCustomerDto): Observable<LoginResponseDto> {
    return this.http
      .post<LoginResponseDto>('/api/v1/auth/register', dto, { withCredentials: true })
      .pipe(
        tap((res) => {
          if (!res.requiresMfa && res.tokens) {
            this.setSession(res.tokens, true);
            this.clearPendingMfa();
          }
        }),
      );
  }

  resetPasswordWithOtp(dto: ResetPasswordWithOtpDto): Observable<LoginResponseDto> {
    return this.http
      .post<LoginResponseDto>('/api/v1/auth/password/reset', dto, { withCredentials: true })
      .pipe(
        tap((res) => {
          if (!res.requiresMfa && res.tokens) {
            this.setSession(res.tokens, true);
            this.clearPendingMfa();
          }
        }),
      );
  }

  verifyMfa(dto: MfaVerifyRequestDto): Observable<LoginResponseDto> {
    return this.http
      .post<LoginResponseDto>('/api/v1/auth/mfa/verify', dto, { withCredentials: true })
      .pipe(
        tap((res) => {
          if (res.tokens) {
            this.setSession(res.tokens);
            this.clearPendingMfa();
          }
        }),
      );
  }

  refreshToken(): Observable<AuthTokenDto> {
    return this.refreshAccessToken();
  }

  logout(redirectTo = '/'): Observable<void> {
    return this.http
      .post<void>('/api/v1/auth/logout', {}, { withCredentials: true })
      .pipe(
        catchError(() => of(void 0)),
        tap(() => {
          this.clearSession();
          void this.router.navigateByUrl(redirectTo);
        }),
        map(() => void 0),
      );
  }

  getProfile(): Observable<ProfileDto> {
    return this.http.get<ProfileDto>('/api/v1/profile');
  }

  refreshAccessToken(): Observable<AuthTokenDto> {
    if (this.refreshInFlight$) {
      return this.refreshInFlight$;
    }

    const currentRefresh = this.sessionSignal()?.refreshToken ?? null;
    const payload = currentRefresh ? { refreshToken: currentRefresh } : {};

    this.refreshInFlight$ = this.http
      .post<AuthTokenDto>('/api/v1/auth/token/refresh', payload, { withCredentials: true })
      .pipe(
        tap((tokens) => this.setSession(tokens)),
        finalize(() => {
          this.refreshInFlight$ = null;
        }),
        shareReplay(1),
      );

    return this.refreshInFlight$;
  }

  getSessions(): Observable<SessionDto[]> {
    return this.http.get<SessionDto[]>('/api/v1/auth/sessions', { withCredentials: true });
  }

  revokeSession(sessionId: string): Observable<void> {
    return this.http.delete<void>(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`, {
      withCredentials: true,
    });
  }

  logoutAll(redirectTo = '/'): Observable<void> {
    return this.logoutAllAsync().pipe(
      catchError(() => of(void 0)),
      tap(() => {
        void this.router.navigateByUrl(redirectTo);
      }),
      map(() => void 0),
    );
  }

  logoutAllAsync(): Observable<unknown> {
    return this.http
      .post('/api/v1/auth/logout-all', {}, { withCredentials: true })
      .pipe(finalize(() => this.clearSession()));
  }

  updateProfile(dto: UpdateProfileDto): Observable<ProfileDto> {
    return this.http.put<ProfileDto>('/api/v1/profile', dto).pipe(
      tap((profile) => {
        const current = this.sessionSignal();
        if (current) {
          this.setSession({
            ...current,
            userId: profile.id,
            fullName: profile.fullName,
            preferredLanguage: profile.preferredLanguage,
            roles: profile.roles,
          });
        } else {
          this.i18n.setFromApiLanguage(profile.preferredLanguage);
        }
      }),
    );
  }

  exportUserData(): Observable<UserDataExportDto> {
    return this.http.get<UserDataExportDto>('/api/v1/profile/export');
  }

  requestAccountDeletion(): Observable<void> {
    return this.http.delete<void>('/api/v1/profile');
  }

  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.http
      .post('/api/v1/profile/password', { currentPassword, newPassword })
      .pipe(map(() => void 0));
  }

  setSession(tokens: AuthTokenDto, rememberMe?: boolean): void {
    const effectiveRemember = rememberMe ?? this.detectRememberMePreference();
    const sanitized: AuthTokenDto = { ...tokens, refreshToken: null };
    this.sessionSignal.set(sanitized);
    this.persistSession(sanitized, effectiveRemember);
    if (sanitized.preferredLanguage) {
      this.i18n.setFromApiLanguage(sanitized.preferredLanguage);
    }
  }

  clearSession(): void {
    this.sessionSignal.set(null);
    this.clearPendingMfa();
    try {
      globalThis.localStorage?.removeItem(AUTH_STORAGE_KEY);
      globalThis.sessionStorage?.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }

  setPendingMfa(ctx: PendingMfaContext): void {
    this.pendingMfaSignal.set(ctx);
    try {
      globalThis.sessionStorage?.setItem(MFA_STATE_KEY, JSON.stringify(ctx));
    } catch {
      // Ignore sessionStorage errors
    }
  }

  clearPendingMfa(): void {
    this.pendingMfaSignal.set(null);
    try {
      globalThis.sessionStorage?.removeItem(MFA_STATE_KEY);
    } catch {
      // Ignore sessionStorage errors
    }
  }

  hasRole(role: RoleName): boolean {
    return this.roles().includes(role);
  }

  hasAnyRole(allowed: readonly RoleName[]): boolean {
    const current = this.roles();
    return allowed.some((r) => current.includes(r));
  }

  resolveHomeRoute(roles: readonly RoleName[] = this.roles()): string {
    if (roles.some((r) => ADMIN_ROLES.includes(r))) {
      return '/admin';
    }
    if (roles.some((r) => STORE_ROLES.includes(r))) {
      return '/store';
    }
    if (roles.includes('Courier')) {
      return '/courier';
    }
    return '/';
  }

  handleSessionExpired(currentUrl: string): void {
    this.clearSession();
    const isStaffArea =
      /^\/store(\/|\?|$)/.test(currentUrl) ||
      /^\/courier(\/|\?|$)/.test(currentUrl) ||
      /^\/admin(\/|\?|$)/.test(currentUrl);
    const loginPath = isStaffArea ? '/staff/signin' : '/signin';
    const isAuthRoute = currentUrl.startsWith('/signin') || currentUrl.startsWith('/staff/signin');
    void this.router.navigate([loginPath], {
      queryParams: isAuthRoute ? undefined : { returnUrl: currentUrl },
    });
  }

  getAccessToken(): string | null {
    return this.sessionSignal()?.accessToken ?? null;
  }

  async getFreshAccessToken(): Promise<string> {
    const current = this.getAccessToken();
    if (!current) {
      return '';
    }

    if (!this.isJwtExpiringSoon(current, 30)) {
      return current;
    }

    try {
      const refreshed = await firstValueFrom(this.refreshAccessToken());
      return refreshed.accessToken ?? current;
    } catch {
      return current;
    }
  }

  private isJwtExpiringSoon(jwt: string, bufferSeconds: number): boolean {
    try {
      const parts = jwt.split('.');
      if (parts.length !== 3) return false;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(base64)) as { exp?: number };
      if (typeof payload.exp !== 'number') return false;
      return payload.exp * 1000 - Date.now() <= bufferSeconds * 1000;
    } catch {
      return false;
    }
  }

  private detectRememberMePreference(): boolean {
    try {
      if (globalThis.sessionStorage?.getItem(AUTH_STORAGE_KEY)) {
        return false;
      }
      return true;
    } catch {
      return true;
    }
  }

  private hasAnyStaffRole(roles: readonly RoleName[]): boolean {
    return roles.some(
      (r) => STORE_ROLES.includes(r) || ADMIN_ROLES.includes(r) || r === 'Courier',
    );
  }

  private readStoredSession(): AuthTokenDto | null {
    try {
      const raw =
        globalThis.localStorage?.getItem(AUTH_STORAGE_KEY) ??
        globalThis.sessionStorage?.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AuthTokenDto;
      if (!parsed?.accessToken) return null;
      return { ...parsed, refreshToken: null };
    } catch {
      return null;
    }
  }

  private persistSession(tokens: AuthTokenDto, rememberMe = true): void {
    try {
      const serialized = JSON.stringify(tokens);
      if (rememberMe) {
        globalThis.localStorage?.setItem(AUTH_STORAGE_KEY, serialized);
        globalThis.sessionStorage?.removeItem(AUTH_STORAGE_KEY);
      } else {
        globalThis.sessionStorage?.setItem(AUTH_STORAGE_KEY, serialized);
        globalThis.localStorage?.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  private readPendingMfa(): PendingMfaContext | null {
    try {
      const raw = globalThis.sessionStorage?.getItem(MFA_STATE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as PendingMfaContext;
    } catch {
      return null;
    }
  }
}
