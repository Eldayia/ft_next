#!/usr/bin/env python3
from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GdkPixbuf, Gio, GLib, Gtk, WebKit2

ROOT = Path(__file__).resolve().parent.parent
URL = "http://127.0.0.1:4318"
HEALTH = URL + "/api/health"
LOG_DIR = ROOT / ".local"
LOG_DIR.mkdir(parents=True, exist_ok=True)

def healthy() -> bool:
    try:
        with urllib.request.urlopen(HEALTH, timeout=0.8) as response:
            return response.status == 200
    except Exception:
        return False


def prepare_services(log) -> None:
    result = subprocess.run(
        ["npx", "tsx", "scripts/services.ts"],
        cwd=ROOT,
        stdout=log,
        stderr=subprocess.STDOUT,
        text=True,
    )
    if result.returncode != 0:
        raise RuntimeError("PostgreSQL n'a pas pu démarrer.")


def start_server(log) -> subprocess.Popen | None:
    if healthy():
        return None
    proc = subprocess.Popen(
        ["npm", "start"],
        cwd=ROOT,
        stdout=log,
        stderr=subprocess.STDOUT,
        start_new_session=True,
        text=True,
    )
    for _ in range(80):
        if healthy():
            return proc
        if proc.poll() is not None:
            raise RuntimeError("Le service Next s'est arrêté au démarrage.")
        time.sleep(0.2)
    raise RuntimeError("Next ne répond pas après son démarrage.")

class NextApplication(Gtk.Application):
    def __init__(self) -> None:
        super().__init__(
            application_id="com.ft_next.training",
            flags=Gio.ApplicationFlags.FLAGS_NONE,
        )
        self.window: Gtk.ApplicationWindow | None = None
        self.server: subprocess.Popen | None = None
        self.log = None

    def do_startup(self) -> None:
        Gtk.Application.do_startup(self)
        settings = Gtk.Settings.get_default()
        if settings is not None:
            settings.set_property("gtk-application-prefer-dark-theme", True)

    def show_error(self, message: str) -> None:
        dialog = Gtk.MessageDialog(
            transient_for=self.window,
            modal=True,
            message_type=Gtk.MessageType.ERROR,
            buttons=Gtk.ButtonsType.CLOSE,
            text="Next n'a pas pu démarrer.",
        )
        dialog.format_secondary_text(message + "\n\nConsulte .local/next-native.log.")
        dialog.run()
        dialog.destroy()

    def do_activate(self) -> None:
        if self.window is not None:
            self.window.present()
            return

        self.log = open(LOG_DIR / "next-native.log", "a", buffering=1)
        try:
            prepare_services(self.log)
            self.server = start_server(self.log)
        except Exception as exc:
            self.show_error(str(exc))
            self.quit()
            return

        window = Gtk.ApplicationWindow(application=self)
        self.window = window
        window.set_title("Ft_Next")
        window.set_default_size(1440, 900)
        window.set_size_request(900, 620)
        window.set_position(Gtk.WindowPosition.CENTER)

        icon = ROOT / "public" / "ft_next.svg"
        try:
            pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(str(icon), 128, 128, True)
            window.set_icon(pixbuf)
        except Exception:
            pass

        # Sans stockage explicite, WebKitGTK garde les cookies en mémoire :
        # la session serait perdue à chaque fermeture de la fenêtre.
        webdata = LOG_DIR / "webkit"
        manager = WebKit2.WebsiteDataManager(
            base_data_directory=str(webdata / "data"),
            base_cache_directory=str(webdata / "cache"),
        )
        manager.get_cookie_manager().set_persistent_storage(
            str(webdata / "cookies.sqlite"), WebKit2.CookiePersistentStorage.SQLITE
        )
        context = WebKit2.WebContext.new_with_website_data_manager(manager)
        context.connect("download-started", self.on_download)
        web = WebKit2.WebView.new_with_context(context)
        web.set_hexpand(True)
        web.set_vexpand(True)
        settings = web.get_settings()
        settings.set_enable_developer_extras(False)
        settings.set_enable_page_cache(True)
        settings.set_enable_smooth_scrolling(True)

        def load_failed(_web, _event, _uri, error):
            self.show_error(str(error))
            return True

        web.connect("load-failed", load_failed)
        web.load_uri(URL)
        window.add(web)
        window.show_all()

    def on_download(self, _context, download) -> None:
        download.connect("decide-destination", self.choose_destination)

    def choose_destination(self, download, suggested: str) -> bool:
        dialog = Gtk.FileChooserDialog(
            title="Enregistrer la sauvegarde",
            transient_for=self.window,
            action=Gtk.FileChooserAction.SAVE,
        )
        dialog.add_buttons("Annuler", Gtk.ResponseType.CANCEL, "Enregistrer", Gtk.ResponseType.ACCEPT)
        dialog.set_do_overwrite_confirmation(True)
        dialog.set_current_name(suggested)
        folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD)
        if folder:
            dialog.set_current_folder(folder)
        if dialog.run() == Gtk.ResponseType.ACCEPT:
            download.set_allow_overwrite(True)
            download.set_destination(dialog.get_uri())
        else:
            download.cancel()
        dialog.destroy()
        return True

    def do_shutdown(self) -> None:
        if self.server is not None and self.server.poll() is None:
            try:
                os.killpg(self.server.pid, signal.SIGTERM)
                self.server.wait(timeout=3)
            except Exception:
                try:
                    os.killpg(self.server.pid, signal.SIGKILL)
                except Exception:
                    pass
        if self.log is not None:
            self.log.close()
        Gtk.Application.do_shutdown(self)


if __name__ == "__main__":
    GLib.set_prgname("com.ft_next.training")
    app = NextApplication()
    raise SystemExit(app.run(sys.argv))
