import { computed } from "vue";
import { authUser } from "../services/authSession";

export function useAuthPermissions() {
  const permissionSet = computed(() => new Set(authUser.value?.permissions ?? []));

  function can(...permissions: string[]) {
    if (!permissions.length) return true;
    return permissions.every((permission) => permissionSet.value.has(permission));
  }

  return {
    user: authUser,
    can,
  };
}
