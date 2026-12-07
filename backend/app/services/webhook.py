import base64
import hashlib
import hmac
import time
import urllib.parse
from typing import Any

import httpx

from app.models.models import WebhookChannel


def _build_feishu_payload(title: str, content: str, secret: str | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "msg_type": "interactive",
        "card": {
            "header": {
                "title": {"tag": "plain_text", "content": f"🔔 {title}"},
                "template": "indigo",
            },
            "elements": [
                {"tag": "markdown", "content": content},
            ],
        },
    }
    if secret:
        ts = str(int(time.time()))
        string_to_sign = f"{ts}\n{secret}"
        hmac_code = hmac.new(string_to_sign.encode("utf-8"), digestmod=hashlib.sha256).digest()
        payload["timestamp"] = ts
        payload["sign"] = base64.b64encode(hmac_code).decode("utf-8")
    return payload


def _build_dingtalk_request(url: str, title: str, content: str, secret: str | None = None) -> tuple[str, dict[str, Any]]:
    target_url = url
    if secret:
        timestamp = str(round(time.time() * 1000))
        string_to_sign = f"{timestamp}\n{secret}"
        hmac_code = hmac.new(
            secret.encode("utf-8"),
            string_to_sign.encode("utf-8"),
            digestmod=hashlib.sha256,
        ).digest()
        sign = urllib.parse.quote_plus(base64.b64encode(hmac_code))
        sep = "&" if "?" in url else "?"
        target_url = f"{url}{sep}timestamp={timestamp}&sign={sign}"

    payload = {
        "msgtype": "markdown",
        "markdown": {
            "title": title,
            "text": f"### 🔔 {title}\n\n{content}",
        },
    }
    return target_url, payload


def _build_wecom_payload(title: str, content: str) -> dict[str, Any]:
    return {
        "msgtype": "markdown",
        "markdown": {
            "content": f"### 🔔 {title}\n{content}",
        },
    }


def send_webhook_message(
    channel: WebhookChannel,
    title: str,
    content: str,
) -> tuple[bool, str]:
    """向飞书 / 钉钉 / 企业微信 / 自定义 Webhook 发送格式化提醒."""
    try:
        target_url = channel.webhook_url.strip()
        if channel.channel_type == "feishu":
            payload = _build_feishu_payload(title, content, channel.secret)
        elif channel.channel_type == "dingtalk":
            target_url, payload = _build_dingtalk_request(target_url, title, content, channel.secret)
        elif channel.channel_type == "wecom":
            payload = _build_wecom_payload(title, content)
        else:
            payload = {
                "title": title,
                "content": content,
                "timestamp": int(time.time()),
                "source": "追风灵投",
            }

        with httpx.Client(timeout=8.0) as client:
            resp = client.post(target_url, json=payload)
            if 200 <= resp.status_code < 300:
                return True, f"HTTP {resp.status_code}: {resp.text[:160]}"
            return False, f"HTTP {resp.status_code}: {resp.text[:160]}"
    except Exception as exc:
        return False, str(exc)[:240]
