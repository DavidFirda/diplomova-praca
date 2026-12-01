export function getAccessCode() {
  return typeof ACCESS_CODE !== "undefined" ? ACCESS_CODE : undefined;
}

export function getAdminToken() {
  return typeof token !== "undefined" ? token : undefined;
}
