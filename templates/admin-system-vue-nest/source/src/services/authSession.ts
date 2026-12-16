import { readonly, ref } from "vue";
import type { AuthPayload, AuthUser } from "../types/admin";

const ACCESS_TOKEN_KEY = "admin-bloom.access-token";
const REFRESH_TOKEN_KEY = "admin-bloom.refresh-token";
const AUTH_USER_KEY = "admin-bloom.user";

function readStoredAuthUser(): AuthUser | null {
  const rawUser = window.localStorage.getItem(AUTH_USER_KEY);
  if (!rawUser) return null;

  try {
    return JSON.parse(rawUser) as AuthUser;
  } catch {
    window.localStorage.removeItem(ACCESS_TOKEN_KEY);
    window.localStorage.removeItem(REFRESH_TOKEN_KEY);
    window.localStorage.removeItem(AUTH_USER_KEY);
    return null;
  }
}

const currentAuthUser = ref<AuthUser | null>(readStoredAuthUser());

export const authUser = readonly(currentAuthUser);

export function getAccessToken() {
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function getStoredAuthUser(): AuthUser | null {
  return currentAuthUser.value;
}

export function getStoredAuthSession(): AuthPayload | null {
  const accessToken = window.localStorage.getItem(ACCESS_TOKEN_KEY);
  const refreshToken = window.localStorage.getItem(REFRESH_TOKEN_KEY);
  const user = currentAuthUser.value;

  if (!accessToken || !refreshToken || !user) return null;
  return { accessToken, refreshToken, user };
}

export function setAuthSession(payload: AuthPayload) {
  window.localStorage.setItem(ACCESS_TOKEN_KEY, payload.accessToken);
  window.localStorage.setItem(REFRESH_TOKEN_KEY, payload.refreshToken);
  window.localStorage.setItem(AUTH_USER_KEY, JSON.stringify(payload.user));
  currentAuthUser.value = payload.user;
}

export function updateStoredAuthUser(user: AuthUser) {
  window.localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
  currentAuthUser.value = user;
}

export function clearAuthSession() {
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  window.localStorage.removeItem(AUTH_USER_KEY);
  currentAuthUser.value = null;
}
