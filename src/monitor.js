import { chromium } from "playwright"

import {
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
  TELEGRAM_UPDATE_CHAT_TITLE,
  OUTAGE_ICON,
  TITLE_TEXT_START,
  REGION,
  CITY,
  STREET,
  HOUSE,
  TARGET,
  ADDRESS,
  SHUTDOWNS_PAGE,
  BLOCKED_PAGE_TIMEOUT,
  RETRIES_MAX_COUNT,
  RETRIES_TIMEOUT,
  SERVICE_MESSAGES_LOOKUP_COUNT,
  SITE_FAILURES_ALERT_PERIOD,
  SITE_FAILURES_FILE,
  SITE_FAILURES_TO_ALERT,
} from "./constants.js"

import {
  checkIsNight,
  deleteLastMessage,
  getCurrentTime,
  loadLastMessage,
  requestMessenger,
  saveLastMessage,
} from "./helpers/index.js"
import { capitalize, loadJson, saveJson } from "./utils.js"

let getInfoRetries = 0
let sendNotificationRetries = 0

class SiteUnavailableError extends Error {}

// Shows what the site returned instead of the shutdowns page
async function logUnexpectedPage(browserPage, response) {
  try {
    const html = await browserPage.content()
    const text = await browserPage.evaluate(
      () => document.body?.innerText || ""
    )
    const frames = browserPage
      .frames()
      .slice(1)
      .map((frame) => frame.url().split("?")[0])

    console.log(
      `🔎 Unexpected page: ${JSON.stringify({
        status: response?.status(),
        title: await browserPage.title(),
        htmlLength: html.length,
        isIncapsula: /incapsula|imperva/i.test(html),
        text: text.replace(/\s+/g, " ").trim().slice(0, 300),
        frames,
      })}`
    )
  } catch (error) {
    console.log(`🔎 Unexpected page not readable: ${error.message}.`)
  }
}

async function getInfo() {
  console.log("🌀 Getting info...")

  const browser = await chromium.launch({ headless: true })

  try {
    const browserPage = await browser.newPage()
    const pageResponse = await browserPage.goto(SHUTDOWNS_PAGE, {
      waitUntil: "load",
    })

    const isBlocked = pageResponse?.status() === 403
    const csrfTokenTag = await browserPage
      .waitForSelector('meta[name="csrf-token"]', {
        state: "attached",
        timeout: isBlocked ? BLOCKED_PAGE_TIMEOUT : undefined,
      })
      .catch(async (error) => {
        await logUnexpectedPage(browserPage, pageResponse)
        if (isBlocked)
          throw new SiteUnavailableError("DTEK site refused access (403)")
        throw error
      })
    const csrfToken = await csrfTokenTag.getAttribute("content")

    const info = await browserPage.evaluate(
      async ({ REGION, CITY, STREET, csrfToken }) => {
        const formData = new URLSearchParams()
        formData.append("method", "getHomeNum")

        if (REGION !== "k") {
          formData.append("data[0][name]", "city")
          formData.append("data[0][value]", CITY)
        }

        formData.append("data[1][name]", "street")
        formData.append("data[1][value]", STREET)
        formData.append("data[2][name]", "updateFact")
        formData.append("data[2][value]", new Date().toLocaleString("uk-UA"))

        const response = await fetch("/ua/ajax", {
          method: "POST",
          headers: {
            "x-requested-with": "XMLHttpRequest",
            "x-csrf-token": csrfToken,
          },
          body: formData,
        })
        return await response.json()
      },
      { REGION, CITY, STREET, csrfToken }
    )

    if (!info?.data) throw Error("power outage info missed")

    console.log("✅ Getting info finished.")
    return info
  } catch (error) {
    console.error(`❌ Getting info failed: ${error.message}.`)
    // The site refused access: do not insist, wait for the next check
    if (error instanceof SiteUnavailableError) throw error
  } finally {
    await browser.close()
  }

  if (getInfoRetries < RETRIES_MAX_COUNT) {
    console.log("🌀 Try getting info again...")
    await new Promise((resolve) => setTimeout(resolve, RETRIES_TIMEOUT))
    getInfoRetries++
    return await getInfo()
  }

  throw new SiteUnavailableError(
    `❌ Getting info failed after ${RETRIES_MAX_COUNT} retries.`
  )
}

function checkIsOutage(info) {
  console.log("🌀 Checking power outage...")

  const house = info.data[HOUSE]
  if (!house) throw Error(`❌ House ${HOUSE} not found.`)

  const { sub_type, start_date, end_date, type } = house
  const isOutageDetected =
    sub_type !== "" || start_date !== "" || end_date !== "" || type !== ""

  isOutageDetected
    ? console.log("🚨 Power outage detected!")
    : console.log("⚡️ No power outage!")

  return isOutageDetected
}

function checkIsScheduled(info) {
  console.log("🌀 Checking whether power outage scheduled...")

  const reason = (info?.data?.[HOUSE]?.sub_type || "").toLowerCase()
  const isUnplanned = reason.includes("авар") || reason.includes("екст")
  // Skip only queue schedule outages, so planned works are reported too
  const isScheduled =
    !isUnplanned &&
    (reason.includes("згідно граф") || reason.includes("стабілізац"))

  isScheduled
    ? console.log("🗓️ Power outage scheduled!")
    : console.log("⚠️ Power outage not scheduled!")

  return isScheduled
}

function generateOutageText(info) {
  const { sub_type, start_date, end_date } = info?.data?.[HOUSE] || {}

  const reason = capitalize(sub_type || "причину не вказано")
  const begin = start_date.split(" ")[0]
  const end = end_date.split(" ")[0]

  const outageText = [
    `🪫 <code>${begin} — ${end}</code>`,
    "",
    `⚠️ <i>${reason}.</i>`,
  ].join("\n")

  return outageText
}

function generateMessage(info, isOutage) {
  console.log("🌀 Generating message...")

  const { updateTimestamp } = info || {}
  const [checkedDate, checkedTime] = getCurrentTime().split(" ")
  const [updateTime, updateDate] = updateTimestamp?.split(" ") || []
  // Show the date only when DTEK data is not from today
  const update =
    updateDate === checkedDate ? updateTime : `${updateDate} ${updateTime}`

  const title = isOutage
    ? "⚡️ <b>Відключення за адресою (поза графіком):</b>"
    : "⚡️ <b>Ремонтні роботи завершені</b>"
  const outageText = isOutage ? generateOutageText(info) : undefined

  const text = [
    title,
    TARGET ? `📍 ${ADDRESS}` : undefined,
    outageText,
    "",
    updateTime ? `📢 <i>Дані ДТЕК: ${update}</i>` : undefined,
    `🤖 <i>Перевірено: ${checkedTime}</i>`,
  ]
    .filter((line) => line !== undefined)
    .join("\n")

  return { text, outageText }
}

async function updateChatTitle(isOutage) {
  if (!TELEGRAM_UPDATE_CHAT_TITLE || TARGET) return

  try {
    const { result } = await requestMessenger("getChat")
    if (!result?.title) return

    const title = result.title.replace(`${OUTAGE_ICON} `, "")
    const newTitle = isOutage
      ? title.replace(TITLE_TEXT_START, `${OUTAGE_ICON} `)
      : title

    if (newTitle === result.title) return

    await requestMessenger("setChatTitle", { title: newTitle })

    await deleteServiceMessages()
  } catch (error) {
    console.error(`❌ Updating chat title failed: ${error.message}.`)
  }
}

async function deleteServiceMessages() {
  const { result = [] } = await requestMessenger("getUpdates", {
    offset: -SERVICE_MESSAGES_LOOKUP_COUNT,
    allowed_updates: ["channel_post"],
  })
  for (const { channel_post: post } of result) {
    if (!post?.pinned_message && !post?.new_chat_title) continue
    await requestMessenger("deleteMessage", {
      chat_id: post.chat.id,
      message_id: post.message_id,
    })
  }
}

async function deleteOldMessage(message_id) {
  // Never throws: the new message is already sent and must not be repeated
  try {
    const data = await requestMessenger("deleteMessage", { message_id })
    if (!data.ok) throw Error(data.description)
    console.log("🗑️ Old message deleted.")
  } catch (error) {
    console.error(`⚠️ Deleting old message failed: ${error.message}.`)
  }
}

async function sendNotification({ text, outageText }) {
  if (!TELEGRAM_BOT_TOKEN) throw Error("❌ Missing telegram bot token.")
  if (!TELEGRAM_CHAT_ID) throw Error("❌ Missing telegram chat id.")

  console.log("🌀 Sending notification...")

  const lastMessage = loadLastMessage() || {}
  const isOutageChanged = lastMessage.outageText !== outageText
  const isEdit = Boolean(lastMessage.message_id) && !isOutageChanged
  const oldMessageId = isEdit
    ? undefined
    : lastMessage.message_id || lastMessage.expired_message_id

  try {
    const data = await requestMessenger(
      isEdit ? "editMessageText" : "sendMessage",
      {
        text,
        parse_mode: "HTML",
        disable_notification: checkIsNight(),
        message_id: isEdit ? lastMessage.message_id : undefined,
      }
    )

    if (data.description?.includes("not modified")) {
      console.log("🟡 Notification not changed.")
      return
    }
    if (!data.ok) throw Error(data.description)

    saveLastMessage({ ...data.result, outageText })

    console.log(`🟢 Notification ${isEdit ? "updated" : "sent"}.`)

    if (oldMessageId) await deleteOldMessage(oldMessageId)
    return
  } catch (error) {
    console.error(`❌ Sending notification failed: ${error.message}.`)

    const isMessageLost =
      /message to edit not found|message can't be edited/i.test(error.message)
    if (isMessageLost) deleteLastMessage()
  }

  if (sendNotificationRetries < RETRIES_MAX_COUNT) {
    console.log("🌀 Try sending notification again...")
    await new Promise((resolve) => setTimeout(resolve, RETRIES_TIMEOUT))
    sendNotificationRetries++
    return await sendNotification({ text, outageText })
  }

  throw Error(
    `❌ Sending notification failed after ${RETRIES_MAX_COUNT} retries.`
  )
}

function handleSiteUnavailable(error) {
  const count = (loadJson(SITE_FAILURES_FILE)?.count || 0) + 1
  saveJson(SITE_FAILURES_FILE, { count })

  if (count % SITE_FAILURES_ALERT_PERIOD === SITE_FAILURES_TO_ALERT) throw error

  console.log(
    `::warning::DTEK site is unavailable, failed checks in a row: ${count}.`
  )
}

async function run() {
  let info
  try {
    info = await getInfo()
  } catch (error) {
    if (!(error instanceof SiteUnavailableError)) throw error
    return handleSiteUnavailable(error)
  }
  if (loadJson(SITE_FAILURES_FILE)?.count)
    saveJson(SITE_FAILURES_FILE, { count: 0 })

  const isOutage = checkIsOutage(info) && !checkIsScheduled(info)

  await updateChatTitle(isOutage)

  if (isOutage || loadLastMessage()?.outageText) {
    const message = generateMessage(info, isOutage)
    await sendNotification(message)
  }
}

run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
