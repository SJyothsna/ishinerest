# How to run ishinerest locally

Requires JDK 17 or newer. Maven is bundled as `mvnw`.

## Run (H2 database, `local` profile)

From the repository root:

```powershell
.\mvnw.cmd spring-boot:run "-Dspring-boot.run.profiles=local"
```

macOS / Linux:

```sh
./mvnw spring-boot:run -Dspring-boot.run.profiles=local
```

Keep the terminal open. Stop with Ctrl+C.

## Check it is running

The backend listens on http://localhost:8080.

```powershell
curl.exe --fail http://localhost:8080/api/v1/catalogue/offerings
```

- Swagger UI: http://localhost:8080/swagger-ui.html
- OpenAPI JSON: http://localhost:8080/v3/api-docs
- H2 console: http://localhost:8080/h2-console

Run from the repository root so the relative H2 file path (`./data/istudy-redesign-v1`) resolves correctly.

## Run the tests

```powershell
.\mvnw.cmd test
```

More detail (PostgreSQL, legacy import, troubleshooting): [RUNNING.md](RUNNING.md). API reference: [API_CONTRACT.md](API_CONTRACT.md).
