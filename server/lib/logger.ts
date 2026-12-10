export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|password|password_hash|passwordhash|token|secret|session_secret|api_key|apikey|gemini_api_key|iban|routing_number|bank_account|tax_id|ssn)$/i;

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(record)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = redactSensitiveData(val, depth + 1);
      }
    }
    return sanitized;
  }

  if (typeof value === 'string') {
    if (/^Bearer\s+\S+/i.test(value)) {
      return 'Bearer [REDACTED]';
    }
    if (/AIza[0-9A-Za-z_-]{20,}/.test(value)) {
      return '[REDACTED_API_KEY]';
    }
  }

  return value;
}

export interface Logger {
  debug: (message: string, meta?: Record<string, unknown>) => void;
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

export function createLogger(options?: {
  level?: LogLevel;
  sink?: (line: string) => void;
}): Logger {
  const configuredLevel = (options?.level ??
    (process.env.LOG_LEVEL as LogLevel | undefined) ??
    'info') as LogLevel;
  const minPriority = LEVEL_PRIORITY[configuredLevel] ?? LEVEL_PRIORITY.info;
  const sink = options?.sink ?? ((line: string) => console.log(line));

  function write(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_PRIORITY[level] < minPriority) {
      return;
    }

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: 'edip-control-plane',
      message,
      ...(meta ? (redactSensitiveData(meta) as Record<string, unknown>) : {}),
    };

    sink(JSON.stringify(entry));
  }

  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
  };
}
