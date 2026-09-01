# Welcome to your Lovable project

## Project info

**URL**: https://lovable.dev/projects/cc868255-abb0-4524-b1c3-9c09dd5a0bb0

## How can I edit this code?

There are several ways of editing your application.

**Use Lovable**

Simply visit the [Lovable Project](https://lovable.dev/projects/cc868255-abb0-4524-b1c3-9c09dd5a0bb0) and start prompting.

Changes made via Lovable will be committed automatically to this repo.

**Use your preferred IDE**

If you want to work locally using your own IDE, you can clone this repo and push changes. Pushed changes will also be reflected in Lovable.

The only requirement is having Node.js & npm installed - [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)

Follow these steps:

```sh
# Step 1: Clone the repository using the project's Git URL.
git clone <YOUR_GIT_URL>

# Step 2: Navigate to the project directory.
cd <YOUR_PROJECT_NAME>

# Step 3: Install the necessary dependencies.
npm i

# Step 4: Start the development server with auto-reloading and an instant preview.
npm run dev
```

**Edit a file directly in GitHub**

- Navigate to the desired file(s).
- Click the "Edit" button (pencil icon) at the top right of the file view.
- Make your changes and commit the changes.

**Use GitHub Codespaces**

- Navigate to the main page of your repository.
- Click on the "Code" button (green button) near the top right.
- Select the "Codespaces" tab.
- Click on "New codespace" to launch a new Codespace environment.
- Edit files directly within the Codespace and commit and push your changes once you're done.

## What technologies are used for this project?

This project is built with:

- Vite
- TypeScript
- React
- shadcn-ui
- Tailwind CSS

## How can I deploy this project?

Simply open [Lovable](https://lovable.dev/projects/cc868255-abb0-4524-b1c3-9c09dd5a0bb0) and click on Share -> Publish.

## Can I connect a custom domain to my Lovable project?

Yes, you can!

To connect a domain, navigate to Project > Settings > Domains and click Connect Domain.

Read more here: [Setting up a custom domain](https://docs.lovable.dev/tips-tricks/custom-domain#step-by-step-guide)

## Native mobile (Android / iOS)

This project is wrapped with [Capacitor](https://capacitorjs.com) for native builds.
Native QR scanning uses Google ML Kit; NFC tag reading is supported on Android.

### Run on Android (Android Studio)

Prerequisite: [Android Studio](https://developer.android.com/studio) installed.

```bash
# 1. Export this project to GitHub from Lovable, then clone it locally
git clone <your-repo>
cd <your-repo>

# 2. Install JS dependencies
npm install

# 3. Add the Android platform (creates the android/ folder)
npx cap add android

# 4. Build the web assets and sync them into the native project
npm run build
npx cap sync android

# 5. Open in Android Studio (or run directly on a device/emulator)
npx cap open android
# or
npx cap run android
```

After the first run, every time you pull new changes:

```bash
npm install && npm run build && npx cap sync
```

### Run on iOS later (requires macOS + Xcode)

```bash
npx cap add ios
npm run build && npx cap sync ios
npx cap open ios
```

### Production build

`capacitor.config.ts` loads the bundled assets from `dist` by default. Run
`npm run build && npx cap sync` before producing a Play Store / App Store build.
If you need device hot reload during development, pass a temporary local server
URL through Capacitor tooling rather than committing it to the production config.
