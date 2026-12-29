import path from "node:path"

export const {
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
  REGION,
  CITY,
  STREET,
  HOUSE,
  TARGET,
  YASNO_GROUP,
} = process.env

export const ADDRESS = [CITY, STREET, HOUSE].filter(Boolean).join(", ")

export const TELEGRAM_UPDATE_CHAT_TITLE =
  process.env.TELEGRAM_UPDATE_CHAT_TITLE !== "false"

export const OUTAGE_ICON = "⚠️"
export const TITLE_TEXT_START = /(?=[\p{L}\p{N}])/u

export const shutdownsPages = {
  k: "https://www.dtek-kem.com.ua/ua/shutdowns",
  kr: "https://www.dtek-krem.com.ua/ua/shutdowns",
  dn: "https://www.dtek-dnem.com.ua/ua/shutdowns",
  o: "https://www.dtek-oem.com.ua/ua/shutdowns",
  d: "https://www.dtek-dem.com.ua/ua/shutdowns",
}

export const SHUTDOWNS_PAGE =
  shutdownsPages[String(REGION).toLocaleLowerCase()] ?? shutdownsPages["kr"]

const ARTIFACTS_DIR = path.resolve("artifacts", TARGET ?? "")

export const LAST_MESSAGE_FILE = path.join(ARTIFACTS_DIR, "last-message.json")
export const SITE_FAILURES_FILE = path.join(ARTIFACTS_DIR, "site-failures.json")
export const EMERGENCY_FILE = path.join(ARTIFACTS_DIR, "emergency.json")

// Kyiv city: region 25, DSO 902
export const YASNO_URL =
  "https://app.yasno.ua/api/blackout-service/public/shutdowns/regions/25/dsos/902/planned-outages"

export const SERVICE_MESSAGES_LOOKUP_COUNT = 10

export const RETRIES_MAX_COUNT = 5
export const RETRIES_TIMEOUT = 5000
export const BLOCKED_PAGE_TIMEOUT = 10000

// A failed run makes GitHub send an email. With a check every 15 minutes:
// fail after about an hour without the DTEK site, then once a day.
export const SITE_FAILURES_TO_ALERT = 4
export const SITE_FAILURES_ALERT_PERIOD = 96
