from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "追风灵投"
    database_url: str = "sqlite:///./fluxinvest_local.db"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    auto_seed_demo: bool = True
    intraday_interval_minutes: int = 5
    crypto_interval_minutes: int = 5
    timezone: str = "Asia/Shanghai"

    # 单用户安全鉴权配置（部署到公网 VPS 时请务必在 .env 修改强密码与 AUTH_SECRET）
    auth_enabled: bool = True
    auth_username: str = "admin"
    auth_password: str = "fluxinvest123"
    auth_secret: str = "fluxinvest-change-this-secret-in-production"
    auth_token_expire_days: int = 7
    auth_remember_days: int = 30
    auth_cookie_secure: bool = False
    enable_api_docs: bool = False

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
