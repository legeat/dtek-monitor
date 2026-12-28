// City-wide emergency shutdowns from YASNO. The DTEK address data used by
// monitor.js does not contain them.
import {
  EMERGENCY_FILE,
  TARGET,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
  YASNO_GROUP,
  YASNO_URL,
} from "./constants.js"
import {
  checkIsNight,
  getCurrentTime,
  requestMessenger,
} from "./helpers/index.js"
import { loadJson, saveJson } from "./utils.js"

const FETCH_ATTEMPTS = 3
const FETCH_TIMEOUT = 15000
const TELEGRAM_ATTEMPTS = 6
const RETRY_DELAY = 5000
// Checks in a row without the emergency status needed to announce the end
const CHECKS_TO_END = 2

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const toKyivDay = (date) =>
  new Date(date).toLocaleDateString("en-CA", { timeZone: "Europe/Kyiv" })

async function getGroup() {
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(YASNO_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT),
      })
      if (!response.ok) throw Error(`HTTP ${response.status}`)

      const group = (await response.json())?.[YASNO_GROUP]
      if (!group) throw Error("group not found")
      return group
    } catch (error) {
      console.error(`❌ Getting YASNO data failed: ${error.message}.`)
      if (attempt < FETCH_ATTEMPTS) await wait(RETRY_DELAY)
    }
  }
}

// true or false when YASNO is clear about today, undefined when it is not
function checkIsEmergency(group) {
  const today = [group?.today, group?.tomorrow].find(
    (day) => day?.date && toKyivDay(day.date) === toKyivDay(Date.now())
  )
  console.log(`🌀 YASNO status: ${today?.status ?? "unknown"}.`)

  if (today?.status === "EmergencyShutdowns") return true
  if (today?.status === "ScheduleApplies") return false
}

function generateText(isEmergency) {
  const time = getCurrentTime().split(" ")[1]

  return [
    isEmergency
      ? "🚨 <b>Екстрені відключення в Києві</b>"
      : "✅ <b>Екстрені відключення скасовано</b>",
    isEmergency ? "Графіки не діють." : "Діють графіки.",
    "",
    `🤖 <i>Перевірено: ${time}</i>`,
  ].join("\n")
}

async function request(method, params) {
  for (let attempt = 1; ; attempt++) {
    let data
    try {
      data = await requestMessenger(method, params)
    } catch (error) {
      // No answer from Telegram: network problems usually pass quickly
      const reason = error.cause?.code ?? error.message
      console.error(`❌ Telegram ${method} failed: ${reason}.`)
      if (attempt >= TELEGRAM_ATTEMPTS) throw error
      await wait(RETRY_DELAY)
      continue
    }
    if (!data.ok) throw Error(data.description)
    return data.result
  }
}

const send = (isEmergency) =>
  request("sendMessage", {
    text: generateText(isEmergency),
    parse_mode: "HTML",
    disable_notification: checkIsNight(),
  })

const edit = (message_id, text) =>
  request("editMessageText", { message_id, text, parse_mode: "HTML" })

async function removeOldMessage(message_id, isEmergency) {
  if (!message_id) return

  try {
    await request("deleteMessage", { message_id })
    console.log("🗑️ Old emergency message deleted.")
  } catch (error) {
    console.error(`⚠️ Deleting old message failed: ${error.message}.`)
    // Telegram may refuse to delete old posts: do not leave a false alarm
    if (isEmergency) return
    await edit(
      message_id,
      "<s>🚨 Екстрені відключення в Києві</s>\nСкасовано."
    ).catch(({ message }) => console.error(`⚠️ Editing failed: ${message}.`))
  }
}

async function run() {
  if (TARGET || !YASNO_GROUP) return
  if (!TELEGRAM_BOT_TOKEN) throw Error("Missing telegram bot token")
  if (!TELEGRAM_CHAT_ID) throw Error("Missing telegram chat id")

  const state = loadJson(EMERGENCY_FILE) || {}
  const isEmergency = checkIsEmergency(await getGroup())

  if (isEmergency === undefined) {
    console.log("::warning::YASNO status is unknown, nothing changed.")
    return
  }

  if (isEmergency === Boolean(state.active)) {
    if (state.checksWithout)
      saveJson(EMERGENCY_FILE, { ...state, checksWithout: 0 })
    if (!isEmergency) return

    try {
      await edit(state.message_id, generateText(true))
      console.log("🟢 Emergency message updated.")
      return
    } catch ({ message }) {
      if (/not modified/i.test(message)) return
      // Only a post removed by hand is worth a new one
      if (!/message to edit not found/i.test(message)) {
        console.error(`⚠️ Updating message failed: ${message}.`)
        return
      }
    }
  }

  if (!isEmergency) {
    const checksWithout = (state.checksWithout || 0) + 1
    if (checksWithout < CHECKS_TO_END) {
      saveJson(EMERGENCY_FILE, { ...state, checksWithout })
      console.log("🟡 Emergency seems over, waiting for the next check.")
      return
    }
  }

  const { message_id } = await send(isEmergency)
  saveJson(EMERGENCY_FILE, { active: isEmergency, message_id })
  console.log(`🟢 Emergency ${isEmergency ? "start" : "end"} sent.`)

  await removeOldMessage(state.message_id, isEmergency)
}

run().catch((error) => {
  console.error(`❌ Emergency check failed: ${error.message}.`)
  process.exitCode = 1
})
