package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.HttpMediaTypeNotAcceptableException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.context.request.async.AsyncRequestTimeoutException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import java.io.IOException;
import java.util.Locale;

@RestControllerAdvice
public class ApiExceptionAdvice {
    private final ApiProblems problems;

    public ApiExceptionAdvice(ApiProblems problems) {
        this.problems = problems;
    }

    @ExceptionHandler(Exception.class)
    public void failure(HttpServletRequest request, HttpServletResponse response, Exception failure) throws IOException {
        if (response.isCommitted() || isClientAbortOrAsyncTimeout(failure)) {
            return;
        }
        Throwable mapped = failure;
        if (failure instanceof HttpRequestMethodNotSupportedException method) {
            String allow = method.getHeaders().getFirst("Allow");
            if (allow != null) response.setHeader("Allow", allow);
            mapped = new BusinessException("METHOD_NOT_ALLOWED", "HTTP method is not allowed for this resource");
        } else if (failure instanceof HttpMediaTypeNotAcceptableException) {
            mapped = new BusinessException("NOT_ACCEPTABLE", "Requested response media type is not supported");
        } else if (failure instanceof NoResourceFoundException || failure instanceof NoHandlerFoundException) {
            mapped = new BusinessException("RESOURCE_NOT_FOUND", "Resource was not found");
        }
        problems.write(request, response, mapped);
    }

    static boolean isClientAbortOrAsyncTimeout(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof AsyncRequestNotUsableException || cause instanceof AsyncRequestTimeoutException) {
                return true;
            }
            if (cause.getClass().getSimpleName().contains("ClientAbort")) {
                return true;
            }
            if (cause instanceof IOException && cause.getMessage() != null) {
                String msg = cause.getMessage().toLowerCase(Locale.ROOT);
                if (msg.contains("broken pipe") || msg.contains("connection reset") || msg.contains("aborted")) {
                    return true;
                }
            }
        }
        return false;
    }
}
