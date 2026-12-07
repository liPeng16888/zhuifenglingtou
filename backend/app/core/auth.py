import base64
from collections import defaultdict
import hashlib
import hmac
import json
import time
from typing import Any

from fastapi import HTTPException, Request, status

from app.core.config import settings

COOKIE_NAME = "flux_session"
MAX_FAILED_ATTEMPTS = 5
LOCK_WINDOW_SECONDS = 15 * 60

# 内存防爆破计数器：{ip: [failed_timestamp, ...]}
_failed_logins: dict[str, list[float]] = defaultdict(list)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + pad)


def get_client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    xri = request.headers.get("x-real-ip")
    if xri:
        return xri.strip()
    return request.client.host if request.client else "unknown"


def check_rate_limit(ip: str) -> int:
    """检查 IP 是否处于防爆破锁定状态，返回剩余锁定秒数（0 表示未锁定）."""
    now = time.time()
    recent = [ts for ts in _failed_logins.get(ip, []) if now - ts < LOCK_WINDOW_SECONDS]
    _failed_logins[ip] = recent
    if len(recent) >= MAX_FAILED_ATTEMPTS:
        oldest = min(recent)
        return max(1, int(LOCK_WINDOW_SECONDS - (now - oldest)))
    return 0


def record_login_failure(ip: str) -> int:
    """记录一次登录失败，返回当前窗口内剩余可尝试次数."""
    now = time.time()
    recent = [ts for ts in _failed_logins.get(ip, []) if now - ts < LOCK_WINDOW_SECONDS]
    recent.append(now)
    _failed_logins[ip] = recent
    return max(0, MAX_FAILED_ATTEMPTS - len(recent))


def clear_login_failures(ip: str) -> None:
    _failed_logins.pop(ip, None)


def verify_credentials(username: str, password: str) -> bool:
    """恒定时间校验单用户账号密码（支持明文或 sha256:<hex> 哈希配置）."""
    user_ok = hmac.compare_digest(username.strip(), settings.auth_username.strip())
    configured = settings.auth_password
    if configured.startswith("sha256:"):
        expected_hex = configured[len("sha256:"):].strip().lower()
        actual_hex = hashlib.sha256(password.encode("utf-8")).hexdigest().lower()
        pass_ok = hmac.compare_digest(actual_hex, expected_hex)
    else:
        pass_ok = hmac.compare_digest(password, configured)
    return user_ok and pass_ok


def create_access_token(username: str, remember_me: bool = True) -> tuple[str, int]:
    """签发 HMAC-SHA256 会话 Token，返回 (token, max_age_seconds)."""
    days = settings.auth_remember_days if remember_me else settings.auth_token_expire_days
    max_age = max(1, days) * 86400
    now = int(time.time())
    payload = {"sub": username, "iat": now, "exp": now + max_age, "v": 1}
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(
        settings.auth_secret.encode("utf-8"),
        payload_b64.encode("ascii"),
        hashlib.sha256,
    ).digest()
    token = f"{payload_b64}.{_b64url_encode(sig)}"
    return token, max_age


def verify_access_token(token: str | None) -> dict[str, Any] | None:
    """校验 Token 签名与有效期，合法返回 payload，否则返回 None."""
    if not token or "." not in token:
        return None
    try:
        payload_b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(
            settings.auth_secret.encode("utf-8"),
            payload_b64.encode("ascii"),
            hashlib.sha256,
        ).digest()
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        if payload.get("sub") != settings.auth_username.strip():
            return None
        return payload
    except Exception:
        return None


def extract_token_from_request(request: Request) -> str | None:
    auth_header = request.headers.get("authorization") or ""
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    cookie_tok = request.cookies.get(COOKIE_NAME)
    if cookie_tok:
        return cookie_tok
    q_tok = request.query_params.get("token")
    if q_tok:
        return q_tok
    return None


def require_auth(request: Request) -> str:
    """FastAPI 依赖项：保护全部受控 API，未通过返回 401."""
    if not settings.auth_enabled:
        return settings.auth_username
    token = extract_token_from_request(request)
    payload = verify_access_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="未登录或登录已过期，请重新登录",
        )
    return str(payload["sub"])
