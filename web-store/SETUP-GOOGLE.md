# Turning on "Sign in with Google"

Google requires every app to be registered by its owner. It is free.

1. Open the [Google Cloud console](https://console.cloud.google.com/projectcreate) and create a project named `As Seen on Browser CSS`. Keep it separate from other extensions, because people see this name when they sign in.
2. Open the [Google Drive API page](https://console.cloud.google.com/apis/library/drive.googleapis.com) and click **Enable**.
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and click **Get started**. Enter the app name and your email, and choose **External**.
4. Under **Data access**, add the scope `https://www.googleapis.com/auth/drive.file`. It lets the extension see only the files it creates.
5. Under **Audience**, click **Publish app**. Otherwise only the test users you list can sign in.
6. Under [Clients](https://console.cloud.google.com/auth/clients), click **Create client**, choose **Web application**, and add this under **Authorized redirect URIs**:

   `https://jkfckhfplkfphlobagdopgfdnoejfhnc.chromiumapp.org/`

   That address belongs to the copy loaded from a folder. The Web Store gives its copy a different ID, so add a second line then: `https://<store item ID>.chromiumapp.org/`
7. Copy the **Client ID**, which ends in `.apps.googleusercontent.com`, into `extension/shared/config.js`. It is not a secret. Never share the **client secret**; the extension doesn't need it.
