/*
 * eSEND 360 website settings. Change these per deployment; nothing else needs editing.
 *   appUrl           the eSEND app the "Sign in" links go to, and that receives the form
 *   enquiryEndpoint  where the contact form posts. Leave empty to use `${appUrl}/api/public/enquiries`.
 *   controller       the legal name of the organisation responsible for enquiry data (privacy notice)
 *   privacyEmail     where visitors write to about their data (privacy notice and footer)
 * The app must list this website's address in its WEBSITE_ORIGINS setting, or it will refuse the form.
 */
window.ESEND360_CONFIG = {
  appUrl: "https://uat.thesendexperts.co.uk",
  enquiryEndpoint: "",
  controller: "",
  privacyEmail: "",
};
