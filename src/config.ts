export function validate(config: NodeJS.ProcessEnv) {
  const production = config.NODE_ENV === "production";
  if (
    !config.SESSION_SECRET ||
    config.SESSION_SECRET.length < 32 ||
    !config.ADMIN_USERNAME ||
    !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(
      config.ADMIN_PASSWORD_HASH || "",
    )
  )
    throw new Error(
      "Set SESSION_SECRET (32+ characters), ADMIN_USERNAME, and a bcrypt ADMIN_PASSWORD_HASH.",
    );
  if (
    production &&
    (!config.APP_ORIGIN ||
      !config.APP_ORIGIN.startsWith("https://") ||
      !config.DB_PATH ||
      !config.SENDGRID_API_KEY ||
      !config.FROM_EMAIL ||
      !config.WORKER_SECRET ||
      config.WORKER_SECRET.length < 32)
  )
    throw new Error(
      "Production requires HTTPS APP_ORIGIN, persistent DB_PATH, email configuration and WORKER_SECRET (32+ characters).",
    );
  return {
    production,
    hash: config.ADMIN_PASSWORD_HASH!,
    secret: config.SESSION_SECRET,
  };
}
