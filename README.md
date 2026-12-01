# Classnote

Classnote is a browser-based student report builder with English, Simplified Chinese, and bilingual display modes. It supports two print-ready report styles and an optional Firebase-backed student roster.

## Run locally

1. Configure Firebase as described below.
2. From this folder, run `python3 -m http.server 8000`.
3. Open `http://localhost:8000`.

The report builder works without Firebase. Account and student-list actions require a configured Firebase project.
The Firebase Web SDK is loaded from Google's official CDN, so the browser needs internet access.

## Configure Firebase

1. Create a Firebase project and register a web app.
2. In Firebase Console → **Authentication → Sign-in method**, enable **Email/Password**.
3. Create a Cloud Firestore database.
4. In Firestore **Rules**, apply the rules in `firebase/firestore.rules`.
5. Copy the web app configuration values from Firebase into `firebase-config.js`:

   ```js
   globalThis.CLASSNOTE_FIREBASE_CONFIG = {
     apiKey: "your-firebase-web-api-key",
     authDomain: "your-project-id.firebaseapp.com",
     projectId: "your-project-id",
     appId: "your-firebase-web-app-id",
   };
   ```

6. Create an account in Classnote.

Add your deployed site domain in Firebase Authentication **Settings → Authorized domains** before using sign-in on that domain.

Firebase web configuration values identify the project and are intended for browser use. Firestore Security Rules in `firebase/firestore.rules` restrict each student roster to its owning authenticated account; never weaken these rules to public read/write access.

Student roster records sync through Firestore. Report drafts are saved in the current browser and are separated by signed-in account; they are not uploaded to Firebase. Changing the display language translates interface and report labels only; teacher-entered notes are left unchanged.
# classnote
