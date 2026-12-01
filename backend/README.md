# Nawly Backend

ASP.NET Core Web API (.NET 10) for the **Nawa Delivery Platform** — see `../Nawa_Delivery_Platform_SRS.pdf`.
Clean Architecture with modular Domain, Application, Infrastructure, and Presentation layers.

```
backend/
├─ Nawly.slnx · global.json · Directory.Build.props
├─ Core/
│  ├─ Nawly.Domain/        Entities (Models/<module>), ValueObjects, Events, Exceptions,
│  │                       Contracts (GenericRepos, SpecificRepos, Specification, UnitOfWork, DbInitializer)
│  ├─ Nawly.Abstraction/   IServices/<feature>  – service interfaces + ports (Sms, Storage, Payment, Dispatch, Pricing)
│  └─ Nawly.Services/      ServicesImplementation/<feature>, Specifications, Mapping, Validators, EventHandlers
├─ Infrastructure/
│  ├─ Nawly.Persistence/   NawlyDbContext, Configurations/<module>, Migrations, Interceptors,
│  │                       Implementations (Repos, UoW, Initializer), Evaluator, Seeds, ProgramExtensions
│  └─ Nawly.Presentation/  Controllers/<area>, Filters, Extensions
├─ Nawly.Shared/           DTOs/<feature>, Common (Pagination, Params, Response, Results), EnumHelper
└─ Nawly.Web/              Program.cs (composition root), Extensions, Hubs (SignalR), Middleware
```

**Dependency direction:** Shared ← Domain / Abstraction ← Services ← Persistence; Abstraction/Domain ← Presentation; Persistence + Presentation ← Web.

**Domain modules (SRS §6):** Identity, Geography, Catalog, Ordering, Delivery, Payments, Promotions, Finance, Engagement, Platform.

## Run

```powershell
# Configure local development secrets (stored outside git via .NET User Secrets)
dotnet user-secrets set "ConnectionStrings:DefaultConnection" "Host=localhost;Port=5432;Database=nawly;Username=postgres;Password=<your_password>" --project Nawly.Web
dotnet user-secrets set "Jwt:SecretKey" "<random-secret-at-least-32-chars>" --project Nawly.Web
dotnet user-secrets set "Security:CodePepper" "<random-pepper-at-least-32-chars>" --project Nawly.Web
dotnet user-secrets set "Storage:SigningSecret" "<random-signing-key-at-least-32-chars>" --project Nawly.Web

dotnet build Nawly.slnx
dotnet run --project Nawly.Web     # Scalar UI at /scalar/v1 (Development)
```

Migrations (once the DbContext exists):

```powershell
dotnet ef migrations add <Name> -p Infrastructure/Nawly.Persistence -s Nawly.Web -o Migrations
```
