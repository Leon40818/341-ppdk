# Run PPDK Learning on a Windows presentation laptop

The ZIP contains the built website, Java API, database configuration and
demo data. Docker Desktop runs the stack. Use Chrome or Edge for the demo.
A separate installation of Java, Node.js, Maven or PostgreSQL is unnecessary.

## First setup

1. Install and start Docker Desktop with the WSL 2 backend and Linux
   containers. Follow the [Docker Desktop Windows installation guide](https://docs.docker.com/desktop/setup/install/windows-install/).
   Wait until the engine is running. Check that `docker compose version`
   reports Compose 2.20.0 or later.
2. Extract the entire ZIP into a local folder, for example `C:\PPDK-Demo`.
   Open PowerShell in the extracted folder containing `Start-LocalDemo.ps1`
   and `compose.yaml`. Run this command. Allow time to download the container
   images on the first run.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Start-LocalDemo.ps1
   ```

   Wait for `Ready. Demo students: 16.` The script creates `.env.local` with
   the packaged demo defaults, starts the services, prepares 16 students and four
   sample reports, and exports `ppdk-local-root.crt` from this laptop's
   gateway. Each fresh setup uses its own Docker project and listens on
   loopback ports 44880 and 44883. Stop the current setup before starting
   another copy on the same laptop.

3. In the same folder, run the following command once with the certificate
   the startup script just exported. This adds the local Caddy root to the
   current Windows user's trusted root store. If Windows asks for
   confirmation, check the certificate and accept it. [Microsoft certutil reference](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/certutil)

   ```powershell
   certutil -user -addstore Root .\ppdk-local-root.crt
   ```

4. Open [https://localhost:44883/login](https://localhost:44883/login) in
   Chrome or Edge. Enter **341-ppdK** and **341-ppdK** and click **Sign in**.
   Check that **Students** contains **demo-02-Choice Help and Finish** and
   **demo-12-Report three end states**. Follow [DEMO.md](DEMO.md).
   Use separate browser profiles for the parallel-student demo.

## Rehearse, stop and restart

Complete the initial download and rehearse while Internet access is
available. Keep the downloaded images, the extracted directory and the
Docker volumes on the laptop. The browser connects to the laptop's API and
database. The server has a separate database initialized from the same
examples.

From the extracted folder, use these commands to view the services or stop.
Stopping preserves students, reports and the local HTTPS certificate.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Start-LocalDemo.ps1 -Action Status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Start-LocalDemo.ps1 -Action Stop
```

Run the startup command again to resume. Keep `.env.local` with the Docker
volumes. If a port is already in use, free ports 44880 and 44883 and retry. If
the browser shows a certificate warning, check that the address uses
`localhost:44883` and that the CA exported from the current gateway is
trusted. Restart the browser if needed after adding the certificate.

To remove trust after the demo, remove the exported certificate by its
thumbprint from the current user's store.

```powershell
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
    (Resolve-Path .\ppdk-local-root.crt).Path
)
certutil -user -delstore Root $cert.Thumbprint
```

## Switch to the server demo

The deployer follows [README.md](README.md) and shares the HTTPS URL.
Open the server's `/login` in Chrome or Edge and follow the same walkthrough.
The deployer handles the public HTTPS certificate. Local Docker can be
stopped while you use the server.
