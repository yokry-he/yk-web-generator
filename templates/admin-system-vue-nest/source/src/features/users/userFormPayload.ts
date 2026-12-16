import type { UserMutationPayload, UserRecord } from "../../types/admin";

export interface UserFormPayloadState {
  name: string;
  email: string;
  phone: string;
  status: UserRecord["status"];
  password: string;
  roleIds: string[];
  employeeId: string | null;
}

export function buildUserMutationPayload(input: {
  mode: "create" | "edit";
  form: UserFormPayloadState;
}): UserMutationPayload {
  return {
    name: input.form.name.trim(),
    email: input.form.email.trim(),
    phone: input.form.phone.trim(),
    status: input.form.status,
    roleIds: [...input.form.roleIds],
    employeeId: input.form.employeeId,
    ...(input.mode === "create" && input.form.password.trim()
      ? { password: input.form.password.trim() }
      : {}),
  };
}
