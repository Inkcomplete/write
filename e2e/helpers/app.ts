// Where the tests find the app. The port is 4173 unless PW_PORT says otherwise, so that two runs on
// one machine (two checkouts, two agents) can each have their own preview server.
export const APP_PORT = Number(process.env.PW_PORT) || 4173;
export const APP_ORIGIN = `http://localhost:${APP_PORT}`;
/** The app's address: the base URL of every page the tests open. */
export const APP_URL = `${APP_ORIGIN}/write/`;
