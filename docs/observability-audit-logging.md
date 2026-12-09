# Audit logs and Loki integration

## Current record flow

Each authenticated mutation request (POST, PATCH, PUT, or DELETE) gets an X-Request-ID response header. A valid inbound X-Request-ID is reused; otherwise the API generates a UUID. The audit interceptor records the actor, role, method, route template, resource, result, HTTP status, duration, and request ID.

The searchable application audit history is stored in MongoDB in the audit_logs collection. Mutation events include the submitted field paths as changedFields, with sensitive contact, billing, and credential field names omitted; values and request bodies are never recorded. System Owners can search it from Corporate Admin → Platform Status. The request ID filter lets an operator match an application record to a log stream.

The API also writes one-line JSON audit events to stdout. If MongoDB persistence fails, the API writes an audit_persistence_failure event to stdout/stderr with the same request ID. Rejected 401/403 requests and HTTP 5xx responses produce security_access_denied or http_server_error JSON events, including route template and actor role but no request body; 5xx events include only the exception type, not its message or stack trace. Some pre-existing application console calls still emit plain text; Alloy should retain unparsed lines instead of dropping them.

## Loki design

Run Grafana Alloy beside the API or as the platform's container log collector. Have Alloy read the API container stdout/stderr, parse each JSON line, and forward it to Loki. A pipeline should retain timestamp, level, service, eventType, requestId, actorRole, action, resource, outcome, statusCode, and durationMs as structured metadata or parsed fields.

Use only low-cardinality stream labels such as service, environment, and level. Do not make requestId, actor IDs, document IDs, URLs with IDs, or customer data labels; search those as structured fields. Keep Loki retention and access control in the observability deployment, and continue using MongoDB audit_logs for the application's paginated audit screen.

Example LogQL after the collector parses the JSON line:

~~~logql
{service="autoservice-pro-service", environment="production"} | json | requestId="<request-id>"
~~~

Do not put request bodies, authorization headers, tokens, or customer contact details into audit events. The API intentionally records route templates and identifiers, not request payloads.

## Deployment work still required

This repository configures structured API output and correlation IDs; it does not configure or deploy Grafana Loki, Alloy, storage, credentials, or retention. The deployment owner should add the collector target and Loki endpoint using the existing infrastructure's secret and environment configuration, then verify that JSON parsing and retention work in that environment.

For manually managed MongoDB Atlas deployments, verify the menu records and permission arrays directly: `menus` should contain active `view:home` (`/landing`) and `view:warranty-claims` (`/warranty`) entries; `policies.permissions` should grant `view:home` to SO, ADM, MNG, ACC, SAL, STC, and MEC, and `view:warranty-claims` to SO, ADM, MNG, SAL, and MEC. Add the same permission keys to existing `users.permissions` snapshots so current accounts receive the intended access. Preserve each document's other permissions. The API reloads the user document on each request, so permission changes take effect on the next request.
