"""An error the API reports to the user as JSON: {"error": message, ...extra}."""


class ApiError(Exception):
    def __init__(self, status, message, **extra):
        super().__init__(message)
        self.status = status
        self.message = message
        self.extra = extra
