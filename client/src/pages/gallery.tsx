import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, Link } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { 
  ArrowLeft, 
  Image as ImageIcon, 
  RefreshCw, 
  Calendar,
  FileImage,
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize2,
  Trash2,
  AlertTriangle
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { fetchGallery, requestGallerySync, fetchDevices, deleteGalleryImage } from "@/lib/api";
import type { MediaAsset, Device } from "@shared/schema";

export default function GalleryPage() {
  const params = useParams<{ deviceId: string }>();
  const deviceId = params.deviceId;
  const [selectedImage, setSelectedImage] = useState<MediaAsset | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [imageToDelete, setImageToDelete] = useState<MediaAsset | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: devices = [] } = useQuery<Device[]>({
    queryKey: ["devices"],
    queryFn: fetchDevices,
  });

  const currentDevice = devices.find(d => d.deviceId === deviceId);

  const { data: gallery = [], isLoading, refetch } = useQuery<MediaAsset[]>({
    queryKey: ["gallery", deviceId],
    queryFn: () => fetchGallery(deviceId!, 100),
    enabled: !!deviceId,
    refetchInterval: 10000,
  });

  const syncMutation = useMutation({
    mutationFn: () => requestGallerySync(deviceId!),
    onSuccess: () => {
      toast({
        title: "Sync Requested",
        description: "Gallery sync has been requested from the device.",
      });
      setTimeout(() => refetch(), 3000);
    },
    onError: () => {
      toast({
        title: "Sync Failed",
        description: "Device might be offline. Please try again later.",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (image: MediaAsset) => deleteGalleryImage(deviceId!, image.id, image.filePath),
    onSuccess: () => {
      toast({
        title: "Imagen Eliminada",
        description: "La imagen ha sido eliminada del dispositivo.",
      });
      queryClient.invalidateQueries({ queryKey: ["gallery", deviceId] });
      setSelectedImage(null);
      setImageToDelete(null);
    },
    onError: () => {
      toast({
        title: "Error",
        description: "No se pudo eliminar la imagen. Intenta de nuevo.",
        variant: "destructive",
      });
      setImageToDelete(null);
    },
  });

  const confirmDelete = (image: MediaAsset, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setImageToDelete(image);
  };

  const handleDelete = () => {
    if (imageToDelete) {
      deleteMutation.mutate(imageToDelete);
    }
  };

  const openImage = (image: MediaAsset, index: number) => {
    setSelectedImage(image);
    setSelectedIndex(index);
  };

  const navigateImage = (direction: 'prev' | 'next') => {
    const newIndex = direction === 'prev' 
      ? (selectedIndex - 1 + gallery.length) % gallery.length
      : (selectedIndex + 1) % gallery.length;
    setSelectedIndex(newIndex);
    setSelectedImage(gallery[newIndex]);
  };

  const formatDate = (date: Date | string | null) => {
    if (!date) return 'Unknown date';
    return new Date(date).toLocaleDateString('es-ES', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const formatFileSize = (bytes: number | null) => {
    if (!bytes) return 'Unknown size';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-card/95 backdrop-blur border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link href="/">
                <Button variant="ghost" size="icon" data-testid="button-back">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              <div>
                <h1 className="text-xl font-bold flex items-center gap-2">
                  <ImageIcon className="h-5 w-5 text-primary" />
                  Device Gallery
                </h1>
                <p className="text-sm text-muted-foreground">
                  {currentDevice?.deviceName || deviceId}
                </p>
              </div>
            </div>
            
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="gap-1">
                <FileImage className="h-3 w-3" />
                {gallery.length} photos
              </Badge>
              <Button 
                variant="outline" 
                size="sm" 
                className="gap-2"
                onClick={() => syncMutation.mutate()}
                disabled={syncMutation.isPending}
                data-testid="button-sync-gallery"
              >
                <RefreshCw className={`h-4 w-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                Sync
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <RefreshCw className="h-12 w-12 text-primary animate-spin" />
            <p className="mt-4 text-muted-foreground">Loading gallery...</p>
          </div>
        ) : gallery.length === 0 ? (
          <Card className="max-w-md mx-auto">
            <CardContent className="py-12 text-center">
              <ImageIcon className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
              <h3 className="font-semibold text-lg mb-2">No Photos Yet</h3>
              <p className="text-muted-foreground text-sm mb-4">
                The device hasn't synced any photos yet. Request a sync to fetch images from the device.
              </p>
              <Button 
                onClick={() => syncMutation.mutate()}
                disabled={syncMutation.isPending}
                data-testid="button-sync-empty"
              >
                <RefreshCw className={`h-4 w-4 mr-2 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                Request Gallery Sync
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            <AnimatePresence>
              {gallery.map((image, index) => (
                <motion.div
                  key={image.id}
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={{ duration: 0.2, delay: index * 0.02 }}
                >
                  <Card 
                    className="overflow-hidden cursor-pointer group hover:ring-2 hover:ring-primary transition-all"
                    onClick={() => openImage(image, index)}
                    data-testid={`gallery-image-${image.id}`}
                  >
                    <div className="aspect-square bg-muted relative overflow-hidden">
                      {image.thumbnailUrl ? (
                        <img 
                          src={image.thumbnailUrl} 
                          alt={image.fileName}
                          className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <FileImage className="h-12 w-12 text-muted-foreground" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                        <Maximize2 className="h-6 w-6 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                    </div>
                    <div className="p-2">
                      <p className="text-xs text-muted-foreground truncate">{image.fileName}</p>
                      <p className="text-xs text-muted-foreground/70">
                        {formatDate(image.capturedAt)}
                      </p>
                    </div>
                  </Card>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </main>

      {/* Lightbox */}
      <Dialog open={!!selectedImage} onOpenChange={() => setSelectedImage(null)}>
        <DialogContent className="max-w-4xl p-0 bg-black/95 border-none">
          <div className="relative">
            {/* Close button */}
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-4 right-4 z-10 text-white hover:bg-white/20"
              onClick={() => setSelectedImage(null)}
              data-testid="button-close-lightbox"
            >
              <X className="h-6 w-6" />
            </Button>

            {/* Navigation */}
            <Button
              variant="ghost"
              size="icon"
              className="absolute left-4 top-1/2 -translate-y-1/2 z-10 text-white hover:bg-white/20"
              onClick={() => navigateImage('prev')}
              data-testid="button-prev-image"
            >
              <ChevronLeft className="h-8 w-8" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-4 top-1/2 -translate-y-1/2 z-10 text-white hover:bg-white/20"
              onClick={() => navigateImage('next')}
              data-testid="button-next-image"
            >
              <ChevronRight className="h-8 w-8" />
            </Button>

            {/* Image */}
            <div className="flex items-center justify-center min-h-[60vh] max-h-[80vh] p-8">
              {selectedImage?.thumbnailUrl ? (
                <img 
                  src={selectedImage.thumbnailUrl}
                  alt={selectedImage.fileName}
                  className="max-w-full max-h-full object-contain rounded-lg"
                />
              ) : (
                <div className="flex flex-col items-center text-white/70">
                  <FileImage className="h-24 w-24 mb-4" />
                  <p>Image not available</p>
                </div>
              )}
            </div>

            {/* Image Info */}
            {selectedImage && (
              <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-6 text-white">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-medium">{selectedImage.fileName}</p>
                    <div className="flex gap-4 mt-2 text-sm text-white/70">
                      <span className="flex items-center gap-1">
                        <Calendar className="h-4 w-4" />
                        {formatDate(selectedImage.capturedAt)}
                      </span>
                      <span>
                        {formatFileSize(selectedImage.fileSize)}
                      </span>
                      <span className="opacity-60">
                        {selectedIndex + 1} / {gallery.length}
                      </span>
                    </div>
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="gap-2"
                    onClick={() => confirmDelete(selectedImage)}
                    disabled={deleteMutation.isPending}
                    data-testid="button-delete-image"
                  >
                    <Trash2 className="h-4 w-4" />
                    Eliminar
                  </Button>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!imageToDelete} onOpenChange={() => setImageToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Eliminar Imagen
            </AlertDialogTitle>
            <AlertDialogDescription>
              ¿Estás seguro de que deseas eliminar esta imagen? Esta acción eliminará la imagen tanto del panel como del dispositivo y no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete"
            >
              {deleteMutation.isPending ? "Eliminando..." : "Eliminar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
