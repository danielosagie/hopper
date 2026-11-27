const ashbyPosting = {
  operation: 'ApiJobPosting',
  query: 'query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {' +
    ' jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {' +
    ' id title departmentName departmentExternalName locationName locationAddress workplaceType employmentType descriptionHtml' +
    ' isListed isConfidential teamNames secondaryLocationNames compensationTierSummary applicationDeadline shouldAskForTextingConsent' +
    ' candidateTextingPrivacyPolicyUrl candidateTextingTermsAndConditionsUrl legalEntityNameForTextingConsent' +
    ' automatedProcessingLegalNotice { automatedProcessingLegalNoticeRuleId automatedProcessingLegalNoticeHtml }' +
    ' applicationForm { id formControls { identifier title } sections { title descriptionHtml isHidden fieldEntries { id field isRequired descriptionHtml isHidden } } sourceFormDefinitionId }' +
    ' surveyForms { id formControls { identifier title } sections { title descriptionHtml isHidden fieldEntries { id field isRequired descriptionHtml isHidden } } sourceFormDefinitionId } } }',
};

export function graphqlRecipe(raw) {
  if (!raw) return [];
  const page = new URL(raw);
  const match = /^\/([a-z0-9_-]+)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\/application)?\/?$/i.exec(page.pathname);
  if (page.origin !== 'https://jobs.ashbyhq.com' || !match) return [];
  return [{ ...ashbyPosting, url: page.origin + '/api/non-user-graphql?op=ApiJobPosting',
    variables: { organizationHostedJobsPageName: match[1], jobPostingId: match[2] } }];
}
