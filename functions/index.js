const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const Anthropic = require("@anthropic-ai/sdk");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const cors = require("cors")({
  origin: ["https://www.mnhcoffee.com", "https://mnhcoffee.com"],
});

initializeApp();

// 이 함수는 유료 Claude API를 쓰므로 관리자 계정만 호출할 수 있게 막는다
const ADMIN_UIDS = ["NLGFQbRlYzP6c8Oy5nvGglDqFgL2"];

async function isAdmin(req) {
  const match = /^Bearer (.+)$/.exec(req.get("Authorization") || "");
  if (!match) return false;
  try {
    const token = await getAuth().verifyIdToken(match[1]);
    return ADMIN_UIDS.includes(token.uid);
  } catch {
    return false;
  }
}

const anthropicApiKey = defineSecret("ANTHROPIC_API_KEY");

const categoryLabel = {
  home: "가정용 전자동 머신",
  commercial: "상업용 그룹헤드 머신",
  capsule: "캡슐 커피머신",
};

exports.generateDescription = onRequest(
  { secrets: [anthropicApiKey] },
  (req, res) => {
    cors(req, res, async () => {
      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
      }

      if (!(await isAdmin(req))) {
        res.status(403).json({ error: "관리자 로그인이 필요합니다." });
        return;
      }

      const { title, category } = req.body || {};
      if (!title || typeof title !== "string" || !title.trim() || title.length > 200) {
        res.status(400).json({ error: "제목을 입력해주세요." });
        return;
      }

      try {
        const client = new Anthropic({ apiKey: anthropicApiKey.value() });
        const label = categoryLabel[category] || "";
        const message = await client.messages.create({
          model: "claude-opus-4-8",
          max_tokens: 500,
          system:
            '너는 커피머신 수리 업체의 수리 사례 등록을 돕는 어시스턴트야. 관리자가 입력한 사례 제목을 보고, 고객에게 보여줄 "수리 내용" 문단을 한국어로 작성해. 증상 → 원인 → 조치 순서로 2~4문장 정도로 간결하게 쓰고, 제목에서 유추할 수 없는 구체적 수치나 사실은 지어내지 마. 다른 설명 없이 본문 내용만 출력해.',
          messages: [
            {
              role: "user",
              content: `사례 제목: ${title.trim()}${label ? `\n카테고리: ${label}` : ""}\n\n위 제목에 맞는 수리 내용 문단을 작성해줘.`,
            },
          ],
        });

        const textBlock = message.content.find((block) => block.type === "text");
        res.status(200).json({ description: textBlock ? textBlock.text.trim() : "" });
      } catch (err) {
        console.error(err);
        res.status(500).json({ error: "생성 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." });
      }
    });
  }
);
