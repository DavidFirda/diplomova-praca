// Stránka predmetu (odkaz v bočnom paneli a cieľ citácií AI asistenta, ktorých
// materiál nie je sprístupnený študentom).
export const COURSE_URL = "https://github.com/ianmagyar/introduction-to-python";

export function getAccessCode() {
  return typeof ACCESS_CODE !== "undefined" ? ACCESS_CODE : undefined;
}

export function getAdminToken() {
  return typeof token !== "undefined" ? token : undefined;
}
