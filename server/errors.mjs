export class HttpError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = message => new HttpError(400, 'invalid_request', message, { fix: message });
export const protectedDestination = () => new HttpError(400, 'protected_destination',
  'Hopper blocked this URL under its read-only policy.');
export const notFound = resource => new HttpError(404, 'not_found', resource + ' was not found.', {
  fix: resource === 'Session' ? 'Open a session with see and use its new ID.' : 'Check the URL or ID and try again.',
});

const fixes = {
  unauthorized: 'Read the local token file and send its contents as a bearer token.',
  approver_required: 'Use the separate local approver credential for the approval route.',
  submit_disabled: 'Use run to stop at the submit control for review.',
  server_closing: 'Restart Hopper and retry.',
  request_too_large: 'Send a JSON body smaller than 256 KiB.',
  model_loading: 'Retry when the model reports ready at /v1/health.',
  model_config: 'Check the model mode, endpoint, and credential in the model setup guide.',
  model_unavailable: 'Check the configured model endpoint, key, and model name. Then retry.',
  pool_limit: 'Close an unused session or retry after a run finishes.',
  pool_closed: 'Restart Hopper and retry.',
  extension_unpaired: 'Pair the extension with this Hopper service.',
  extension_busy: 'Wait for the current extension run to finish.',
  extension_browsing: 'Turn off browse mode in the extension.',
  proposal_limit: 'Finish or reject the open approval proposal, then retry.',
  proposal_expired: 'Start a new dry run to create a proposal.',
  proposal_not_found: 'Open the run in the dashboard and check its proposal ID.',
  approval_exists: 'Use the existing approval or start a new dry run.',
  invalid_approval: 'Use the token issued by /v1/approvals for this service.',
  approval_used: 'Start a new dry run and approve its new proposal.',
  approval_expired: 'Start a new dry run and approve its new proposal.',
  commit_loopback_only: 'Use the dashboard to review the dry result. Approval is available for registered loopback fixtures.',
  field_changed: 'Start a new dry run and review its field proof.',
  control_moved: 'Start a new dry run and review its submit control.',
  page_changed: 'Start a new dry run and review the current page.',
  commit_blocked: 'Open the browser audit in the dashboard before starting a new dry run.',
  commit_unconfirmed: 'Check the posting site for an existing application before submitting.',
  captcha_interactive: 'Open the posting site and complete the verification by hand.',
  commit_file_not_approved: 'Choose a file saved in the local approved-files directory.',
  commit_allowlist_invalid: 'Save the posting list again with hopper allow-postings.',
  commit_host_not_allowlisted: 'Have the operator review the exact posting URL.',
  commit_url_not_allowlisted: 'Have the operator review the exact posting URL.',
  commit_endpoint_not_allowlisted: 'Have the operator review the exact submit endpoint.',
  commit_adapter_unsupported: 'Create a dry run with the local Playwright adapter.',
  proposal_not_dry: 'Create a proposal with a dry run.',
  task_busy: 'Save the answers after the current task pass finishes.',
  task_model_limit: 'Use fewer sources or a lower application limit and retry.',
  task_wall_time_limit: 'Use fewer sources or a lower application limit and retry.',
  tasks_unavailable: 'Start the local Playwright service to run background tasks.',
  offline_only: 'Use a bundled fixture URL or restart Hopper without --offline.',
  robots_denied: 'Use a URL whose robots.txt permits Hopper to read it.',
  protected_destination: 'Use a permitted read-only page URL.',
  action_approval: 'Use an approved flow to save this change.',
  page_gated: 'Open an accessible page or use an already paired dedicated browser if a sign-in is required.',
  browser_unverified: 'Check the browser audit in the dashboard and retry after resolving the failed check.',
  page_read_failed: 'Check that the URL opens in Chromium and try again.',
  browser_action_failed: 'Use the recovery call or choose a candidate from the proof. Take a fresh snapshot if the page changed.',
  intent_failed: 'Run see again and check the current field ID, operation, and allowed values.',
  extraction_incomplete: 'Check the schema against the visible fields. Configure a local model for fields that rules cannot map.',
  goal_incomplete: 'Open the run trace and try a more specific goal or provide the missing data.',
  chromium_install: 'Check network access to Playwright downloads and run Hopper again.',
  chromium_launch: 'Install Chromium system libraries with npx playwright install-deps chromium, then retry.',
  cli_usage: 'Run hopper --help for the command and its arguments.',
  input_file: 'Check the input file path and make sure it contains valid JSON.',
  state_access: 'Use a writable HOPPER_HOME and check its token file permissions.',
  address_in_use: 'Use an unused port or connect to the Hopper service already listening there.',
  service_unreachable: 'Start hopper serve and check HOPPER_URL and the token file.',
  invalid_response: 'Check that HOPPER_URL points to Hopper and that the service is up to date.',
  model_download: 'Check disk space and network access to Hugging Face, then retry hopper model pull.',
  internal_error: 'Open a fresh session and repeat the last request.',
};

export function issue(code, message, fix, candidates) {
  const line = value => String(value).replace(/\s+/g, ' ').trim();
  return { code, message: line(message), fix: typeof fix === 'string' ? fix : line(fixes[code] ?? fixes.internal_error),
    ...(Array.isArray(candidates) && candidates.length && { candidates }) };
}

export function publicError(error) {
  return error instanceof HttpError ? issue(error.code, error.message, error.details.fix, error.details.candidates) :
    issue('internal_error', 'The browser service failed while handling this request.');
}
