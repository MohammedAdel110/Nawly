# syntax=docker/dockerfile:1

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY ["Nawly.Web/Nawly.Web.csproj", "Nawly.Web/"]
COPY ["Nawly.Shared/Nawly.Shared.csproj", "Nawly.Shared/"]
COPY ["Core/Nawly.Domain/Nawly.Domain.csproj", "Core/Nawly.Domain/"]
COPY ["Core/Nawly.Abstraction/Nawly.Abstraction.csproj", "Core/Nawly.Abstraction/"]
COPY ["Core/Nawly.Services/Nawly.Services.csproj", "Core/Nawly.Services/"]
COPY ["Infrastructure/Nawly.Persistence/Nawly.Persistence.csproj", "Infrastructure/Nawly.Persistence/"]
COPY ["Infrastructure/Nawly.Presentation/Nawly.Presentation.csproj", "Infrastructure/Nawly.Presentation/"]

RUN dotnet restore "Nawly.Web/Nawly.Web.csproj"

COPY . .
RUN dotnet publish "Nawly.Web/Nawly.Web.csproj" -c Release -o /app/publish /p:UseAppHost=false --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
WORKDIR /app

RUN mkdir -p /app/wwwroot/uploads /app/App_Data/private-uploads \
    && chown -R $APP_UID:$APP_UID /app

COPY --from=build --chown=$APP_UID:$APP_UID /app/publish .

ENV ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_URLS=http://+:8080 \
    DOTNET_EnableDiagnostics=0

EXPOSE 8080
USER $APP_UID

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8080 && printf 'GET /health/ready HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n' >&3 && head -n 1 <&3 | grep -q '200'"]

ENTRYPOINT ["dotnet", "Nawly.Web.dll"]
