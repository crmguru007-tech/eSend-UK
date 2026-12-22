/*
 * eSEND 360 website settings. Change these per deployment; nothing else needs editing.
 * Leave a value empty ("") to hide the line that uses it.
 *   appUrl           the eSEND app that "Log in" goes to and that receives the forms
 *   enquiryEndpoint  where the forms post. Empty means `${appUrl}/api/public/enquiries`.
 *   companyName      registered company name, for the footer
 *   companyNumber    company number, for the footer
 *   controller       legal name of the organisation responsible for form data (privacy page)
 *   privacyEmail     where visitors write about their data
 *   phone, email     "Rather ring?" and "Rather write?" on the contact page
 * The app must list this website's address in its WEBSITE_ORIGINS setting, or it refuses the forms.
 */
window.ESEND360_CONFIG = {
  appUrl: "https://uat.thesendexperts.co.uk",
  enquiryEndpoint: "",
  companyName: "",
  companyNumber: "",
  controller: "",
  privacyEmail: "",
  phone: "",
  email: "",
};
