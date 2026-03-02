import { useState, useEffect } from "react";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Download, Smartphone, QrCode, CheckCircle, AlertCircle, Upload } from "lucide-react";

interface DownloadInfo {
  downloadUrl: string;
  qrCode: string;
  apkExists: boolean;
  fileSize: number;
  fileName: string;
  version: string;
}

export default function DownloadPage() {
  const [downloadInfo, setDownloadInfo] = useState<DownloadInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    fetchDownloadInfo();
  }, []);

  const fetchDownloadInfo = async () => {
    try {
      const response = await fetch("/api/app/download-info");
      const data = await response.json();
      setDownloadInfo(data);
    } catch (error) {
      console.error("Failed to fetch download info:", error);
    } finally {
      setLoading(false);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.name.endsWith('.apk')) {
      alert("Por favor selecciona un archivo APK");
      return;
    }

    const sizeMB = (file.size / (1024 * 1024)).toFixed(1);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('apk', file);

      const response = await fetch("/api/app/upload", {
        method: "POST",
        body: formData,
      });

      if (response.ok) {
        const result = await response.json();
        await fetchDownloadInfo();
        alert(`APK subido exitosamente (${sizeMB} MB)`);
      } else {
        const errorData = await response.text();
        console.error("Upload failed:", response.status, errorData);
        alert(`Error al subir el APK (${response.status}): ${errorData || "Error desconocido"}`);
      }
    } catch (error: any) {
      console.error("Upload error:", error);
      alert(`Error de conexión al subir el APK: ${error?.message || "Verifica tu conexión a internet"}`);
    } finally {
      setUploading(false);
      if (event.target) event.target.value = '';
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white" data-testid="download-page">
      <div className="container mx-auto px-4 py-8 max-w-4xl">
        <Link href="/">
          <Button variant="ghost" className="mb-6 text-slate-400 hover:text-white" data-testid="button-back">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Volver al Panel
          </Button>
        </Link>

        <div className="text-center mb-8">
          <div className="w-20 h-20 bg-gradient-to-br from-indigo-500 to-purple-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Smartphone className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-3xl font-bold mb-2">Descargar CareGuard</h1>
          <p className="text-slate-400">Aplicación Android para monitoreo remoto</p>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-500"></div>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-6">
            {/* QR Code Card */}
            <Card className="bg-slate-900 border-slate-800">
              <CardHeader>
                <CardTitle className="text-white flex items-center gap-2">
                  <QrCode className="w-5 h-5 text-indigo-400" />
                  Escanear con el celular
                </CardTitle>
                <CardDescription className="text-slate-400">
                  Escanea este código QR desde el celular donde quieres instalar la app
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col items-center">
                {downloadInfo?.qrCode ? (
                  <div className="bg-white p-4 rounded-xl mb-4">
                    <img 
                      src={downloadInfo.qrCode} 
                      alt="QR Code para descargar" 
                      className="w-64 h-64"
                      data-testid="img-qr-download"
                    />
                  </div>
                ) : (
                  <div className="w-64 h-64 bg-slate-800 rounded-xl flex items-center justify-center mb-4">
                    <p className="text-slate-500 text-sm">QR no disponible</p>
                  </div>
                )}
                
                {downloadInfo?.apkExists ? (
                  <div className="flex items-center gap-2 text-green-400">
                    <CheckCircle className="w-4 h-4" />
                    <span className="text-sm">APK disponible</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-amber-400">
                    <AlertCircle className="w-4 h-4" />
                    <span className="text-sm">APK no subido aún</span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Download Info Card */}
            <Card className="bg-slate-900 border-slate-800">
              <CardHeader>
                <CardTitle className="text-white flex items-center gap-2">
                  <Download className="w-5 h-5 text-indigo-400" />
                  Descargar directamente
                </CardTitle>
                <CardDescription className="text-slate-400">
                  Descarga el archivo APK e instálalo manualmente
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="bg-slate-800 rounded-lg p-4 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-400">Archivo:</span>
                    <span className="text-white font-medium">{downloadInfo?.fileName || "careguard.apk"}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-400">Versión:</span>
                    <span className="text-white font-medium">{downloadInfo?.version || "1.0.0"}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-400">Tamaño:</span>
                    <span className="text-white font-medium">
                      {downloadInfo?.fileSize ? formatFileSize(downloadInfo.fileSize) : "N/A"}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-400">Estado:</span>
                    <span className={downloadInfo?.apkExists ? "text-green-400" : "text-amber-400"}>
                      {downloadInfo?.apkExists ? "Disponible" : "No disponible"}
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  {downloadInfo?.apkExists && (
                    <a 
                      href="/api/app/download" 
                      download="careguard.apk"
                      className="block"
                    >
                      <Button 
                        className="w-full bg-indigo-600 hover:bg-indigo-700"
                        data-testid="button-download-apk"
                      >
                        <Download className="w-4 h-4 mr-2" />
                        Descargar APK
                      </Button>
                    </a>
                  )}
                  
                  <label className="block">
                    <input
                      type="file"
                      accept=".apk"
                      onChange={handleFileUpload}
                      className="hidden"
                      data-testid="input-upload-apk"
                    />
                    <Button 
                      className={`w-full ${downloadInfo?.apkExists ? 'bg-slate-700 hover:bg-slate-600' : 'bg-amber-600 hover:bg-amber-700'}`}
                      disabled={uploading}
                      asChild
                    >
                      <span className="cursor-pointer">
                        <Upload className="w-4 h-4 mr-2" />
                        {uploading ? "Subiendo..." : (downloadInfo?.apkExists ? "Actualizar APK" : "Subir APK")}
                      </span>
                    </Button>
                  </label>
                </div>
              </CardContent>
            </Card>

            {/* Instructions Card */}
            <Card className="bg-slate-900 border-slate-800 md:col-span-2">
              <CardHeader>
                <CardTitle className="text-white">Instrucciones de instalación</CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="space-y-4 text-slate-300">
                  <li className="flex gap-3">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-sm font-bold">1</span>
                    <div>
                      <p className="font-medium">Escanea el código QR o descarga el APK</p>
                      <p className="text-sm text-slate-400">Usa la cámara del celular para escanear el QR o descarga el archivo directamente</p>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-sm font-bold">2</span>
                    <div>
                      <p className="font-medium">Permite la instalación desde fuentes desconocidas</p>
                      <p className="text-sm text-slate-400">Ve a Ajustes → Seguridad → Permitir instalación de apps desconocidas</p>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-sm font-bold">3</span>
                    <div>
                      <p className="font-medium">Instala la aplicación</p>
                      <p className="text-sm text-slate-400">Abre el archivo APK descargado y toca "Instalar"</p>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-sm font-bold">4</span>
                    <div>
                      <p className="font-medium">Vincula el dispositivo</p>
                      <p className="text-sm text-slate-400">Abre CareGuard, escanea el QR de vinculación y acepta los permisos</p>
                    </div>
                  </li>
                </ol>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
