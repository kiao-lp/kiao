---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# SharePoint Online setup

The skill uses Microsoft Graph v1.0 in the Microsoft 365 global cloud. The worker reads
`sharepoint.json` from `KIAO_WORKER_STATE_PATH`. The fallback is `.kiao-config` under
`KIAO_WORKER_DCMS_ROOT`, then `KIAO_WORKER_ROOT_PATH` or `/tmp`. Outside a worker turn, set
`KIAO_WORKER_STATE_PATH` to the intended worker's absolute state directory.

Keep `sharepoint.json` readable by the worker account only. For unattended use, configure
an Entra application and put its tenant ID, application ID and secret value in the file.
`searchRegion` is required for indexed search with application credentials. Use the target
site collection's `dataLocationCode`. Site lookup and direct reads and edits work without
`searchRegion`.
[Client credentials](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow) ·
[Application search and region](https://learn.microsoft.com/en-us/graph/search-concept-searchall)

```json
{
  "tenantId": "<Entra tenant ID>",
  "clientId": "<Entra application ID>",
  "clientSecret": "<Entra client secret value>",
  "searchRegion": "EUR"
}
```

Microsoft lists `Sites.Read.All` for reading pages and list entries and `Sites.ReadWrite.All`
for updating them. An administrator grants consent for application permissions. For a site-bound
app, use `Sites.Selected` and a grant on each authorized site for endpoints that accept selected
permissions. Use the known-site commands in that case. Tenant site search and indexed search
require their own supported permissions.
[Graph permissions](https://learn.microsoft.com/en-us/graph/permissions-reference) ·
[Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview) ·
[Search for sites](https://learn.microsoft.com/en-us/graph/api/site-search?view=graph-rest-1.0) ·
[Microsoft Search permissions](https://learn.microsoft.com/en-us/graph/api/resources/search-api-overview?view=graph-rest-1.0)

For a delegated session, put a short-lived Microsoft Graph token from an authorized work or school
account in `accessToken` instead of the application credentials. Replace it after expiry. The
token needs the endpoint's delegated scopes and the user needs access to the SharePoint resource.

Use `site get` with a known site URL, followed by `page list SITE --limit 1`, to check access.
On `401`, check the token audience or expiry. On `403`, check Graph permissions, consent and site
grants. A `404` can also indicate missing access or an ID from the wrong resource type. On `429`,
respect `retryAfter`. Check the target before repeating a write with an uncertain result.
