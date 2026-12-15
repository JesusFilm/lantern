import pg from 'pg';
import { AccessError } from './membership.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { ApplicationLogging, LogReferences } from './logging.js';

const contexts = new WeakMap<Request, {log: ApplicationLogging; refs: LogReferences}>();

export function requestLogging(log: ApplicationLogging): RequestHandler {
  return (req, res, next) => {
    const reference = randomUUID();
    res.set('X-Lantern-Request-Ref', reference);
    contexts.set(req, {log, refs:{request_ref:reference}});
    next();
  };
}

export function identifyLogSession(req: Request, token: string) {
  const context = contexts.get(req);
  if (context) {
    // Domain-separated from the authentication token hash stored in sessions.
    context.refs.session_ref = createHash('sha256').update('lantern-diagnostics-v1\0')
      .update(token).digest('hex').slice(0,32);
  }
}

export function logReviewRequest(req: Request) {
  logRequest(req, 'focus.review_requested', 'focus.request_review');
}

export function logFocusConfirmation(req: Request) {
  logRequest(req, 'focus.confirmed', 'focus.confirm');
}

export function logFailure(req: Request, error: unknown) {
  if (error instanceof AccessError && error.expected) return;
  const kind = error instanceof pg.DatabaseError ? 'database' : 'application';
  logRequest(req, 'server.exception', undefined, kind);
}

export function logRequest(req: Request, event: Parameters<ApplicationLogging['emit']>[0], operation?: string, error_kind?: LogReferences['error_kind']) {
  const context = contexts.get(req);
  if (!context) return;
  // Express's registered route template contains placeholders in place of member or document IDs.
  const template: unknown = req.route?.path;
  const name = operation ?? (typeof template === 'string' ? req.method + ' ' + template : 'http.request');
  void context.log.emit(event, name, {...context.refs, error_kind}).catch(() => {});
}
